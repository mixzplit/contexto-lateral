import { atom, read, update } from 'claude-code'
import type { EngineInterface, HookStream, Register, TurnStepChunk, TurnStepResult } from 'claude-code'

import type {
  AgenteEnCurso,
  AgenteRetirado,
  BaseDeCambios,
  CambiosDeGit,
  Contexto,
  LimiteDeUso,
  ModeloUsado,
  Proyecto,
  ServidorMcp,
  ShellEnSegundoPlano,
  TareaEnSegundoPlano,
} from '../types'

const PANEL = 'contexto-lateral'
/**
 * La vista de agentes es un panel aparte del lateral: el motor recuerda que un panel se pidió a ventana
 * completa y un clic en él lo vuelve a abrir así, o sea que cualquier clic en la barra lateral la reabriría.
 */
const PANEL_DE_AGENTES = 'contexto-lateral-agentes'

const contexto = atom({ plugin: 'contexto-lateral', key: 'contexto' } as const, null)
const compactacion = atom({ plugin: 'contexto-lateral', key: 'compactacion' } as const, null)
const modelos = atom({ plugin: 'contexto-lateral', key: 'modelos' } as const, [])
const version = atom({ plugin: 'contexto-lateral', key: 'version' } as const, null)
const modVersion = atom({ plugin: 'contexto-lateral', key: 'modVersion' } as const, null)
const versionNueva = atom({ plugin: 'contexto-lateral', key: 'versionNueva' } as const, null)
const modeloPrincipal = atom({ plugin: 'contexto-lateral', key: 'modeloPrincipal' } as const, null)
const proyecto = atom({ plugin: 'contexto-lateral', key: 'proyecto' } as const, null)
const agentes = atom({ plugin: 'contexto-lateral', key: 'agentes' } as const, [])
const retirados = atom({ plugin: 'contexto-lateral', key: 'retirados' } as const, [])
const ventanas = atom({ plugin: 'contexto-lateral', key: 'ventanas' } as const, {})
const limites = atom({ plugin: 'contexto-lateral', key: 'limites' } as const, [])
const shells = atom({ plugin: 'contexto-lateral', key: 'shells' } as const, [])
const mcp = atom({ plugin: 'contexto-lateral', key: 'mcp' } as const, null)
const mcpConsultando = atom({ plugin: 'contexto-lateral', key: 'mcpConsultando' } as const, false)
/** Los servidores MCP de la sesión tal como los publica el motor: cambia solo cuando uno se conecta o se cae. */
const mcpDelMotor = atom({ plugin: 'engine', key: 'servers' } as const, undefined)
const cambios = atom({ plugin: 'contexto-lateral', key: 'cambios' } as const, null)
const baseDeCambios = atom({ plugin: 'contexto-lateral', key: 'baseDeCambios' } as const, null)
const cambiosPorRevisar = atom({ plugin: 'contexto-lateral', key: 'cambiosPorRevisar' } as const, false)
const cuadro = atom({ plugin: 'contexto-lateral', key: 'cuadro' } as const, 0)
const aviso = atom({ plugin: 'contexto-lateral', key: 'aviso' } as const, null)
/** El agente cuya tarjeta está desplegada (con su detalle) en la vista de agentes. */
const abierto = atom({ plugin: 'contexto-lateral', key: 'abierto' } as const, null)

type Uso = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

const COLORES_DE_MODELO: ReadonlyArray<readonly [string, string]> = [
  ['opus', '#BA68C8'],
  ['sonnet', '#4FC3F7'],
  ['haiku', '#81C784'],
  ['fable', '#FFB74D'],
]

export const colorDeModelo = (id: string): string =>
  COLORES_DE_MODELO.find(([familia]) => id.includes(familia))?.[1] ?? 'subtle'

export const colorDeContexto = (percent: number): string =>
  percent >= 85 ? 'error' : percent >= 60 ? 'warning' : 'success'

/**
 * El llenado que muestra la barra. El motor da la ventana del modelo, pero `/context` mide contra la de compactación
 * cuando es menor: en ese caso el porcentaje se recalcula sobre ella.
 */
export const llenadoDeContexto = (ctx: Contexto, deCompactacion: number | null): Contexto => {
  if (ctx.tokens === undefined || deCompactacion === null || deCompactacion >= ctx.window) {
    return ctx
  }

  return { tokens: ctx.tokens, window: deCompactacion, percent: Math.min(100, Math.round((ctx.tokens / deCompactacion) * 100)) }
}

export const formatear = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n)

const GLIFOS_GRUESOS = { lleno: '█', vacio: '░' }

/** Un trazo en vez de un bloque: la celda no se achica, pero la barra se ve más delgada. */
export const GLIFOS_FINOS = { lleno: '━', vacio: '─' }

export const armarBarra = (percent: number, ancho: number, glifos = GLIFOS_GRUESOS) => {
  const llenos = Math.round((Math.min(100, Math.max(0, percent)) / 100) * ancho)

  return { llenos: glifos.lleno.repeat(llenos), vacios: glifos.vacio.repeat(ancho - llenos) }
}

const VENTANAS_DE_USO = [
  { kind: 'five_hour', etiqueta: '5 horas' },
  { kind: 'seven_day', etiqueta: 'Semanal' },
] as const

/** De todo lo que reporta la API (también `spend_limit` de un gateway) solo se muestran estas dos. */
export const ventanasDeUso = (lista: ReadonlyArray<LimiteDeUso>) =>
  VENTANAS_DE_USO.map(({ kind, etiqueta }) => ({
    etiqueta,
    limite: lista.find(l => l.kind === kind) ?? null,
  }))

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

const dosDigitos = (n: number): string => String(n).padStart(2, '0')

/** La hora en que se reinicia, absoluta para que no se quede vieja entre mediciones; con el día si no es hoy. */
export const textoDeReinicio = (resetsAt: string, ahora: number): string | null => {
  const reinicio = new Date(resetsAt)
  if (Number.isNaN(reinicio.getTime())) {
    return null
  }

  const hoy = new Date(ahora)
  const esHoy =
    reinicio.getFullYear() === hoy.getFullYear() &&
    reinicio.getMonth() === hoy.getMonth() &&
    reinicio.getDate() === hoy.getDate()
  const hora = `${dosDigitos(reinicio.getHours())}:${dosDigitos(reinicio.getMinutes())}`

  return esHoy ? hora : `${DIAS[reinicio.getDay()]} ${hora}`
}

/** La API reporta la ventana con la última respuesta: pasado el reinicio, el porcentaje ya no vale. */
export const ventanaVencida = (resetsAt: string | undefined, ahora: number): boolean =>
  resetsAt !== undefined && Date.parse(resetsAt) <= ahora

export const modeloCorto = (id: string): string =>
  id.replace(/^claude-/, '').replace(/-\d{8}$/, '')

export const nombreDe = (ruta: string): string =>
  ruta.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || ruta

export const numeroDeVersion = (texto: string): string => texto.split(' ')[0] ?? texto

export const recortar = (texto: string, maximo: number): string =>
  texto.length > maximo ? `${texto.slice(0, Math.max(0, maximo - 1))}…` : texto

/** Un 20% del ancho de la terminal, con piso y techo para que el panel siga siendo legible. */
export const anchoParaTerminal = (total: number): number =>
  Math.min(60, Math.max(36, Math.round(total * 0.2)))

/** Lo que ocupa la ventana en un request: lo no cacheado más lo que leyó y escribió el caché. */
export const entradaDelRequest = (uso: Uso): number =>
  uso.input_tokens + uso.cache_read_input_tokens + uso.cache_creation_input_tokens

export const acumular = (lista: ModeloUsado[], id: string, uso: Uso): ModeloUsado[] => {
  const previo = lista.find(m => m.id === id)
  const sumado: ModeloUsado = {
    id,
    turnos: (previo?.turnos ?? 0) + 1,
    entrada: (previo?.entrada ?? 0) + uso.input_tokens + uso.cache_creation_input_tokens,
    salida: (previo?.salida ?? 0) + uso.output_tokens,
    cache: (previo?.cache ?? 0) + uso.cache_read_input_tokens,
  }

  return previo ? lista.map(m => (m.id === id ? sumado : m)) : [...lista, sumado]
}

export const conTokensDeAgente = (
  lista: AgenteEnCurso[],
  id: string,
  modelo: string,
  tokens: number,
  visto: number,
): AgenteEnCurso[] => lista.map(a => (a.id === id ? { ...a, modelo, tokens, visto } : a))

export const INACTIVIDAD_DE_WORKFLOW_MS = 10 * 60 * 1000

/**
 * `$.agent.list()` no lista los agentes de un workflow, así que no se los puede dar de baja
 * por ausencia: caducan solo si pasan mucho tiempo sin dar señales de vida.
 */
export const sigueEnCurso = (
  agente: AgenteEnCurso,
  vivos: ReadonlySet<string>,
  ahora: number,
): boolean =>
  agente.esWorkflow ? ahora - agente.visto < INACTIVIDAD_DE_WORKFLOW_MS : vivos.has(agente.id)

/** Cuántos agentes terminados se recuerdan para poder reponerlos si un mensaje los reanuda. */
export const RETIRADOS_RECORDADOS = 20

/**
 * Un `turn.step` tan pegado al `SubagentStop` de su agente no es una reanudación sino el cierre
 * de la misma corrida: no se lo repone. Una reanudación real vuelve a dar pasos y se adopta en el siguiente.
 */
export const VENTANA_DE_RETIRO_MS = 5000

const ESTADOS_FINALES_DE_AGENTE: readonly string[] = ['completed', 'failed', 'killed']

export const conRetirado = (
  previos: AgenteRetirado[],
  agente: AgenteEnCurso,
  ahora: number,
): AgenteRetirado[] =>
  [
    ...previos.filter(r => r.id !== agente.id),
    {
      id: agente.id,
      descripcion: agente.descripcion,
      tipo: agente.tipo,
      enSegundoPlano: agente.enSegundoPlano,
      detenido: ahora,
    },
  ].slice(-RETIRADOS_RECORDADOS)

type AgenteListado = { description: string; type: string; status: string; parentId?: string }

/**
 * Un agente que da pasos sin estar en el panel y que la API todavía lista como vivo es uno terminado
 * que un mensaje reanudó (no hay `agent.spawn` en una reanudación). Nunca se adopta uno que la API
 * no lista (los forks del motor, los agentes de un workflow caducado) ni uno que la API da por terminado.
 */
export const adoptarAgente = (datos: {
  id: string
  modelo: string
  tokens: number
  ahora: number
  listado: AgenteListado | undefined
  retirado: AgenteRetirado | undefined
}): AgenteEnCurso | null => {
  const { id, modelo, tokens, ahora, listado, retirado } = datos

  if (listado === undefined || ESTADOS_FINALES_DE_AGENTE.includes(listado.status)) {
    return null
  }
  if (retirado !== undefined && ahora - retirado.detenido < VENTANA_DE_RETIRO_MS) {
    return null
  }

  return {
    id,
    descripcion: retirado?.descripcion || listado.description || '(reanudado)',
    tipo: retirado?.tipo ?? listado.type,
    modelo,
    // un mensaje reanuda al agente sin bloquear al que lo envía: corre en segundo plano
    enSegundoPlano: retirado?.enSegundoPlano ?? true,
    esWorkflow: false,
    tokens,
    visto: ahora,
    padre: listado.parentId ?? null,
    corrida: null,
    inicio: ahora,
  }
}

/** Sin la ventana del modelo (del principal, o informada por un agente suyo) no se inventa un porcentaje. */
export const porcentajeDeAgente = (
  agente: AgenteEnCurso,
  conocidas: Record<string, number>,
): number | null => {
  const ventana = conocidas[agente.modelo]

  return agente.tokens === null || !ventana
    ? null
    : Math.min(100, Math.round((agente.tokens / ventana) * 100))
}

/** Cada cuánto avanza la animación de la vista de agentes. Solo late mientras hay agentes en curso. */
export const PASO_DE_ANIMACION_MS = 200

const RUEDA = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

/** El giro de la rueda de «trabajando» en un cuadro de la animación. */
export const ruedaEnCuadro = (numero: number): string =>
  RUEDA[((numero % RUEDA.length) + RUEDA.length) % RUEDA.length] ?? '⠋'

/** `12s`, `3m 05s`, `1h 02m`. */
export const formatearDuracion = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const horas = Math.floor(total / 3600)
  const minutos = Math.floor((total % 3600) / 60)
  const segundos = total % 60

  if (horas > 0) {
    return `${horas}h ${dosDigitos(minutos)}m`
  }

  return minutos > 0 ? `${minutos}m ${dosDigitos(segundos)}s` : `${segundos}s`
}

export const etiquetaDeAgente = (agente: AgenteEnCurso): string =>
  agente.esWorkflow ? ' [workflow]' : agente.enSegundoPlano ? ' [2º plano]' : ''

/**
 * Un nodo del grafo de agentes: un subagente o, sin id propio, el grupo de agentes que lanzó una
 * corrida de workflow. `hijos` son los agentes que ese nodo lanzó a su vez.
 */
export type NodoDeAgente = {
  clave: string
  tipo: 'agente' | 'corrida'
  agente: AgenteEnCurso | null
  /** Solo en un nodo de corrida: el id de la corrida (`wf_…`). */
  corrida: string | null
  hijos: NodoDeAgente[]
}

const claveDeCorrida = (agente: AgenteEnCurso): string | null =>
  agente.corrida || (agente.esWorkflow ? 'workflow' : null)

/** Los hermanos de una misma corrida de workflow cuelgan de un nodo de corrida, puesto donde estaba el primero. */
const nodosDe = (
  agentes: ReadonlyArray<AgenteEnCurso>,
  clavePadre: string,
  construir: (agente: AgenteEnCurso) => NodoDeAgente,
): NodoDeAgente[] => {
  const nodos: NodoDeAgente[] = []
  const corridas = new Map<string, NodoDeAgente>()

  for (const agente of agentes) {
    const corrida = claveDeCorrida(agente)

    if (corrida === null) {
      nodos.push(construir(agente))
      continue
    }

    let grupo = corridas.get(corrida)

    if (grupo === undefined) {
      grupo = { clave: `${clavePadre}/corrida:${corrida}`, tipo: 'corrida', agente: null, corrida, hijos: [] }
      corridas.set(corrida, grupo)
      nodos.push(grupo)
    }

    grupo.hijos.push(construir(agente))
  }

  return nodos
}

/**
 * El árbol de quién lanzó a quién. Un agente cuyo padre ya no figura (terminó) cuelga de la sesión
 * principal, igual que uno guardado por una versión anterior, que no sabía quién lo lanzó.
 */
export const armarArbolDeAgentes = (lista: ReadonlyArray<AgenteEnCurso>): NodoDeAgente[] => {
  const ids = new Set(lista.map(a => a.id))
  const hijosDe = new Map<string, AgenteEnCurso[]>()
  const raices: AgenteEnCurso[] = []

  for (const agente of lista) {
    const padre = agente.padre ?? null

    if (padre !== null && padre !== agente.id && ids.has(padre)) {
      hijosDe.set(padre, [...(hijosDe.get(padre) ?? []), agente])
    } else {
      raices.push(agente)
    }
  }

  const visitados = new Set<string>()
  const construir = (agente: AgenteEnCurso): NodoDeAgente => {
    visitados.add(agente.id)
    const hijos = (hijosDe.get(agente.id) ?? []).filter(h => !visitados.has(h.id))

    return { clave: agente.id, tipo: 'agente', agente, corrida: null, hijos: nodosDe(hijos, agente.id, construir) }
  }

  const arbol = nodosDe(raices, 'raiz', construir)

  // un ciclo de padres (A hijo de B y B hijo de A) los dejaría sin raíz: se los muestra igual
  for (const agente of lista) {
    if (!visitados.has(agente.id)) {
      arbol.push(construir(agente))
    }
  }

  return arbol
}

export type FilaDeArbol = {
  nodo: NodoDeAgente
  /** Por cada nivel de ancestros, si debajo siguen hermanos: ahí se dibuja la guía `│`. */
  guias: boolean[]
  esUltimo: boolean
}

/** El árbol en el orden en que se dibuja, con lo que cada fila necesita para trazar sus guías. */
export const aplanarArbol = (raices: ReadonlyArray<NodoDeAgente>): FilaDeArbol[] => {
  const filas: FilaDeArbol[] = []
  const recorrer = (nodos: ReadonlyArray<NodoDeAgente>, guias: boolean[]) => {
    nodos.forEach((nodo, posicion) => {
      const esUltimo = posicion === nodos.length - 1
      filas.push({ nodo, guias, esUltimo })
      recorrer(nodo.hijos, [...guias, !esUltimo])
    })
  }

  recorrer(raices, [])

  return filas
}

/** Renglones de la tarjeta de un agente: borde, tres líneas (modelo, tarea, actividad) y borde. */
export const ALTO_DE_TARJETA = 5

/** Renglones que ocupa un nodo: la tarjeta de un agente (más su detalle si está desplegada) o la línea de una corrida. */
export const altoDeNodo = (nodo: NodoDeAgente, desplegado = false): number =>
  nodo.tipo === 'agente' ? ALTO_DE_TARJETA + (desplegado ? ALTO_DE_DETALLE : 0) : 1

/** Lo que va a la izquierda de un nodo en cada uno de sus renglones: las guías de sus ancestros y su propio codo. */
export const guiasDeNodo = (fila: FilaDeArbol, desplegado = false): string[] => {
  const alto = altoDeNodo(fila.nodo, desplegado)
  const codo = alto === 1 ? 0 : 1
  const ancestros = fila.guias.map(sigue => (sigue ? '│  ' : '   ')).join('')

  return Array.from({ length: alto }, (_, renglon) => {
    if (renglon === codo) {
      return `${ancestros}${fila.esUltimo ? '└─ ' : '├─ '}`
    }

    // antes del codo la línea baja desde el padre; después sigue solo si quedan hermanos
    return `${ancestros}${renglon < codo || !fila.esUltimo ? '│  ' : '   '}`
  })
}

/** Lo que se sabe, en vivo, de lo que hace un agente: sale de los trozos de su stream y de sus llamadas a herramientas. */
export type ActividadDeAgente = {
  /** Lo último que escribió, en una sola línea. */
  texto: string
  /** Sus últimas llamadas a herramientas (`Bash: git status`), la más reciente al final. */
  llamadas: string[]
  /** Lo último que hizo: escribir, pensar o llamar a una herramienta; `null` si todavía no hizo nada. */
  ultimo: 'texto' | 'pensando' | 'herramienta' | null
}

export const ACTIVIDAD_VACIA: ActividadDeAgente = { texto: '', llamadas: [], ultimo: null }

/** Cuántos caracteres del final de lo que escribió se recuerdan. */
export const COLA_DE_TEXTO = 600
export const LLAMADAS_RECORDADAS = 6
/** De cuántos agentes se recuerda la actividad a la vez: el más viejo se olvida, para no crecer sin tope. */
export const AGENTES_CON_ACTIVIDAD = 100

export const conTexto = (actividad: ActividadDeAgente, texto: string): ActividadDeAgente => ({
  ...actividad,
  texto: `${actividad.texto}${texto}`.replace(/\s+/g, ' ').slice(-COLA_DE_TEXTO),
  ultimo: 'texto',
})

export const conPensando = (actividad: ActividadDeAgente): ActividadDeAgente => ({
  ...actividad,
  ultimo: 'pensando',
})

export const conLlamada = (actividad: ActividadDeAgente, llamada: string): ActividadDeAgente => ({
  ...actividad,
  llamadas: [...actividad.llamadas, llamada].slice(-LLAMADAS_RECORDADAS),
  ultimo: 'herramienta',
})

/** Los campos de la entrada de una herramienta que mejor dicen qué hace, del más al menos útil. */
const CAMPOS_DE_LLAMADA = ['command', 'pattern', 'file_path', 'path', 'url', 'query', 'description', 'prompt']

/**
 * Una ruta que no entra se queda con sus dos últimos tramos (`…/hooks/register.tsx`): lo que importa
 * de un archivo es cuál es, no en qué carpeta de la máquina está.
 */
export const acortarRuta = (ruta: string, maximo = 40): string => {
  const limpia = ruta.replace(/\\/g, '/')

  if (limpia.length <= maximo) {
    return limpia
  }

  const final = limpia.split('/').filter(tramo => tramo !== '').slice(-2).join('/')

  return final.length < limpia.length ? `…/${final}` : limpia
}

/** `Bash: git status`, `Read: src/index.ts`: el nombre de la herramienta y lo que la entrada tenga de más claro. */
export const resumenDeLlamada = (herramienta: string, entrada: Readonly<Record<string, unknown>>): string => {
  // un shell casi siempre empieza con `cd <ruta> &&`, que se come el ancho y tapa el comando de verdad
  const deShell =
    (herramienta === 'Bash' || herramienta === 'PowerShell') && typeof entrada.command === 'string'
      ? etiquetaDeShell(entrada.command, typeof entrada.description === 'string' ? entrada.description : '')
      : ''
  const campo = CAMPOS_DE_LLAMADA.find(nombre => typeof entrada[nombre] === 'string' && entrada[nombre] !== '')
  const valor = campo === undefined ? '' : String(entrada[campo]).replace(/\s+/g, ' ').trim()
  const generico = campo === 'file_path' || campo === 'path' ? acortarRuta(valor) : valor
  const detalle = deShell !== '' ? deShell : generico

  return recortar(detalle === '' ? herramienta : `${herramienta}: ${detalle}`, 80)
}

/** Lo último de un texto que entre en `ancho` columnas, con una elipsis delante si se cortó. */
export const finalDe = (texto: string, ancho: number): string =>
  texto.length <= ancho ? texto : `…${texto.slice(-Math.max(1, ancho - 1))}`

/**
 * Lo que dice la tarjeta cuando no llegó nada del agente. «Visible» y no «todavía»: puede que no haya
 * hecho nada, o que el mod no vea su actividad (un workflow remoto no tiene bucle local, y un reload
 * vacía la memoria de lo que ya había llegado).
 */
export const SIN_ACTIVIDAD = 'sin actividad visible'

export type EstadoDeAgente = 'escribiendo' | 'herramienta' | 'pensando' | 'esperando'

/** Lo que hace el agente ahora, según lo último que llegó de él. */
export const estadoDeAgente = (actividad: ActividadDeAgente | undefined): EstadoDeAgente => {
  switch (actividad?.ultimo) {
    case 'texto':
      return 'escribiendo'
    case 'herramienta':
      return 'herramienta'
    case 'pensando':
      return 'pensando'
    default:
      return 'esperando'
  }
}

/** Un color por estado, del tema, para que sigan a la persona sea cual sea su tema (claro u oscuro). */
export const COLOR_DE_ESTADO: Readonly<Record<EstadoDeAgente, string>> = {
  escribiendo: 'success',
  herramienta: 'suggestion',
  pensando: 'permission',
  esperando: 'subtle',
}

/**
 * Íconos de un solo ancho y sin versión emoji. `✎` (U+270E) y `⚙` (U+2699) los dibuja a doble ancho
 * la terminal del dueño, como emoji, y se comen el espacio que sigue (verificado en sus capturas).
 */
export const ICONO_DE_ESTADO: Readonly<Record<EstadoDeAgente, string>> = {
  escribiendo: '≡',
  herramienta: '▸',
  pensando: '…',
  esperando: '·',
}

/** El rombo (◊, de la tabla clásica de Windows) marca la línea de una corrida de workflow. */
export const ICONO_DE_CORRIDA = '◊'

const ORDEN_DE_ESTADOS: readonly EstadoDeAgente[] = ['escribiendo', 'herramienta', 'pensando', 'esperando']

/** Cuántos agentes hay en cada estado, en un orden fijo y sin los estados vacíos. */
export const resumenDeEstados = (
  estados: ReadonlyArray<EstadoDeAgente>,
): Array<{ estado: EstadoDeAgente; cantidad: number }> =>
  ORDEN_DE_ESTADOS.map(estado => ({ estado, cantidad: estados.filter(e => e === estado).length })).filter(
    r => r.cantidad > 0,
  )

/** La línea de actividad de la tarjeta en dos partes, para colorear el ícono por estado y dejar el texto aparte. */
export const partesDeActividad = (
  actividad: ActividadDeAgente | undefined,
  ancho: number,
): { estado: EstadoDeAgente; icono: string; texto: string } => {
  const estado = estadoDeAgente(actividad)
  const icono = ICONO_DE_ESTADO[estado]
  const sitio = Math.max(1, ancho - 2)

  if (actividad === undefined) {
    return { estado, icono, texto: SIN_ACTIVIDAD }
  }

  switch (estado) {
    case 'escribiendo':
      return { estado, icono, texto: finalDe(actividad.texto.trim(), sitio) }
    case 'herramienta':
      return { estado, icono, texto: recortar(actividad.llamadas.at(-1) ?? 'herramienta', sitio) }
    case 'pensando':
      return { estado, icono, texto: 'pensando' }
    default:
      return { estado, icono, texto: SIN_ACTIVIDAD }
  }
}

/** La línea de actividad de la tarjeta: qué está haciendo el agente ahora. */
export const lineaDeActividad = (actividad: ActividadDeAgente | undefined, ancho: number): string => {
  const { estado, icono, texto } = partesDeActividad(actividad, ancho)

  return estado === 'esperando' ? texto : `${icono} ${texto}`
}

export const ANCHO_DEL_MEDIDOR = 8
/** Con menos ancho que esto la tarjeta muestra solo el porcentaje, sin la barra. */
export const ANCHO_PARA_EL_MEDIDOR = 30

export type CargaDeAgente = {
  tokens: string
  barra: { llenos: string; vacios: string } | null
  porcentaje: string
  /** Columnas que ocupa todo junto: la descripción de la tarjeta se recorta para dejarles sitio. */
  largo: number
}

/** Lo que la tarjeta muestra a la derecha de su descripción: los tokens, el medidor de contexto y su porcentaje. */
export const cargaDeAgente = (tokens: number | null, porcentaje: number | null, ancho: number): CargaDeAgente => {
  if (tokens === null) {
    return { tokens: '', barra: null, porcentaje: '', largo: 0 }
  }

  const texto = formatear(tokens)
  const pct = porcentaje === null ? '' : `${porcentaje}%`
  const barra =
    porcentaje !== null && ancho >= ANCHO_PARA_EL_MEDIDOR ? armarBarra(porcentaje, ANCHO_DEL_MEDIDOR, GLIFOS_FINOS) : null
  const largo = texto.length + (barra === null ? 0 : ANCHO_DEL_MEDIDOR + 1) + (pct === '' ? 0 : pct.length + 1)

  return { tokens: texto, barra, porcentaje: pct, largo }
}

/** Cuántos puntos de estado muestra, como mucho, la línea de una corrida de workflow. */
export const PUNTOS_DE_UNA_CORRIDA = 10

/** Cada cuántos cuadros de la animación el pulso baja un renglón. */
export const CUADROS_POR_RENGLON_DEL_PULSO = 2

/**
 * El renglón de guía encendido en este cuadro: el pulso baja por las guías que se ven (las vacías se
 * saltan) y vuelve a empezar arriba. Da -1 si no hay ninguna guía.
 */
export const indiceDelPulso = (numeroDeCuadro: number, guias: ReadonlyArray<string>): number => {
  const visibles = guias.flatMap((guia, indice) => (guia.trim() === '' ? [] : [indice]))

  if (visibles.length === 0) {
    return -1
  }

  const paso = Math.floor(Math.max(0, numeroDeCuadro) / CUADROS_POR_RENGLON_DEL_PULSO)

  return visibles[paso % visibles.length] ?? -1
}

/** Parte un texto en líneas de hasta `ancho` caracteres, por palabras, y se queda con las últimas. */
export const envolver = (texto: string, ancho: number, maximoDeLineas: number): string[] => {
  const lineas: string[] = []
  let actual = ''

  for (const palabra of texto.split(' ')) {
    if (palabra === '') {
      continue
    }

    const entera = palabra.length > ancho ? palabra.slice(0, ancho) : palabra

    if (actual === '') {
      actual = entera
    } else if (actual.length + 1 + entera.length <= ancho) {
      actual = `${actual} ${entera}`
    } else {
      lineas.push(actual)
      actual = entera
    }
  }

  if (actual !== '') {
    lineas.push(actual)
  }

  return lineas.slice(-maximoDeLineas)
}

export const LINEAS_DE_LLAMADAS = 3
export const LINEAS_DE_TEXTO = 3
/** Renglones fijos del detalle de una tarjeta desplegada: el guía del árbol la acompaña renglón por renglón. */
export const ALTO_DE_DETALLE = 1 + LINEAS_DE_LLAMADAS + 1 + LINEAS_DE_TEXTO
/** En qué renglón del detalle empieza el título de «lo último que escribió»; el del renglón 0 es el de las llamadas. */
export const RENGLON_DEL_TITULO_DE_TEXTO = 1 + LINEAS_DE_LLAMADAS

const rellenar = (lineas: string[], cantidad: number): string[] =>
  [...lineas, ...Array.from({ length: cantidad }, () => '')].slice(0, cantidad)

/** El detalle de una tarjeta desplegada: siempre ALTO_DE_DETALLE líneas de hasta `ancho` caracteres. */
export const lineasDeDetalle = (actividad: ActividadDeAgente | undefined, ancho: number): string[] => {
  const llamadas = (actividad?.llamadas ?? []).slice(-LINEAS_DE_LLAMADAS).map(l => recortar(l, ancho))
  const texto = actividad?.texto.trim() ?? ''
  // si lo recordado llegó al tope, lo escrito empezó antes: la primera línea lo avisa con una elipsis
  const cortado = (actividad?.texto.length ?? 0) >= COLA_DE_TEXTO
  const escrito = envolver(cortado ? `…${texto}` : texto, ancho, LINEAS_DE_TEXTO)

  return [
    'Últimas llamadas',
    ...rellenar(llamadas.length === 0 ? ['(ninguna todavía)'] : llamadas, LINEAS_DE_LLAMADAS),
    'Lo último que escribió',
    ...rellenar(escrito.length === 0 ? ['(nada todavía)'] : escrito, LINEAS_DE_TEXTO),
  ].map(linea => recortar(linea, ancho))
}

/**
 * La actividad de cada agente, en memoria del módulo y no en un átomo: llega trozo a trozo, muchas
 * veces por segundo, y un átomo redibujaría a cada trozo. La vista grande la lee en cada cuadro de su
 * animación. Un reload la pierde y se vuelve a llenar sola.
 */
const actividades = new Map<string, ActividadDeAgente>()

const anotarActividad = (id: string, cambio: (previa: ActividadDeAgente) => ActividadDeAgente) => {
  const nueva = cambio(actividades.get(id) ?? ACTIVIDAD_VACIA)

  // se vuelve a insertar: el último de la lista es el más reciente y el primero, el que se olvida
  actividades.delete(id)
  actividades.set(id, nueva)

  if (actividades.size > AGENTES_CON_ACTIVIDAD) {
    const masViejo = actividades.keys().next().value

    if (masViejo !== undefined) {
      actividades.delete(masViejo)
    }
  }
}

const anotarTrozo = (id: string, trozo: TurnStepChunk) => {
  if (trozo.kind === 'text') {
    anotarActividad(id, previa => conTexto(previa, trozo.text))
  } else if (trozo.kind === 'thinking') {
    anotarActividad(id, conPensando)
  }
}

const anotarLlamada = (id: string, llamada: string) => {
  anotarActividad(id, previa => conLlamada(previa, llamada))
}

const olvidarActividad = (id: string) => {
  actividades.delete(id)
}

/** Lo que se sabe de lo que hace el agente: lo que escribió y las herramientas que llamó. */
export const actividadDe = (id: string): ActividadDeAgente | undefined => actividades.get(id)

/**
 * Pasa los trozos del stream de un agente tal cual y anota lo que escribe, para mostrarlo en su
 * tarjeta. Es el patrón de la doc para un hook que transforma un stream: `for await` y después
 * `stream.result`.
 */
async function* observarPaso(flujo: HookStream<TurnStepChunk, TurnStepResult>, agenteId: string) {
  for await (const trozo of flujo) {
    try {
      anotarTrozo(agenteId, trozo)
    } catch {
      // observar nunca debe romper el turno
    }

    yield trozo
  }

  return await flujo.result
}

/** `summary` calcula el desglose en la máquina, sin pedirle nada a la API. */
const revisarCompactacion = async ($: EngineInterface) => {
  try {
    const { context } = await $.session.usage({ breakdown: 'summary' })
    const ventana = context.breakdown?.rawMaxTokens

    if (ventana) {
      await update($, compactacion, () => ventana)
    }
  } catch {
    // sin desglose: la barra sigue con lo último leído, o con la ventana del modelo
  }
}

/** Dónde se recuerdan, entre sesiones, las ventanas que el panel aprendió de cada modelo. */
const CLAVE_DE_VENTANAS = 'ventanas'

/** Lo guardado viene del disco: solo valen los modelos con una ventana numérica positiva. */
const leerVentanasGuardadas = async ($: EngineInterface): Promise<Record<string, number>> => {
  const guardado: unknown = await $.store.get(CLAVE_DE_VENTANAS)
  const validas: Record<string, number> = {}

  if (typeof guardado === 'object' && guardado !== null && !Array.isArray(guardado)) {
    for (const [modelo, ventana] of Object.entries(guardado)) {
      if (typeof ventana === 'number' && Number.isFinite(ventana) && ventana > 0) {
        validas[modelo] = ventana
      }
    }
  }

  return validas
}

const recordarVentana = async ($: EngineInterface, modelo: string, ventana: number) => {
  const guardadas = await leerVentanasGuardadas($)

  if (guardadas[modelo] !== ventana) {
    await $.store.set(CLAVE_DE_VENTANAS, { ...guardadas, [modelo]: ventana })
  }
}

/**
 * El motor manda la ventana del modelo de un agente cuando este usa una herramienta y cuando termina. Se anota solo
 * en la sesión: los agentes corren en paralelo y dos escrituras de lo guardado a la vez podrían pisarse.
 */
const aprenderVentanaDeAgente = async (
  $: EngineInterface,
  e: { agent_id?: string; model?: string; context_window?: { context_window_size: number } },
) => {
  const ventana = e.context_window?.context_window_size

  if (e.agent_id === undefined || !ventana) {
    return
  }

  try {
    // con el id de modelo que el panel ya tiene del agente: el de este aviso puede traer el sufijo [1m]
    const modelo = (await read($, agentes)).find(a => a.id === e.agent_id)?.modelo ?? e.model

    if (modelo && (await read($, ventanas))[modelo] !== ventana) {
      await update($, ventanas, previas => ({ ...previas, [modelo]: ventana }))
    }
  } catch {
    // observar nunca debe romper nada
  }
}

/**
 * No hay una lista de shells en la API: se infieren de tres señales (el resultado del Bash o
 * PowerShell que lo lanzó, el aviso de fin, la lista `background_tasks` del hook Stop), y esta
 * cota evita que un aviso perdido deje un fantasma para siempre. Si el shell seguía vivo, la
 * próxima lista del motor lo repone.
 */
export const INACTIVIDAD_DE_SHELL_MS = 2 * 60 * 60 * 1000

/** Cada cuánto se revisa el vencimiento aunque la sesión esté quieta. */
export const REVISION_DE_SHELLS_MS = 5 * 60 * 1000

const ESTADOS_FINALES_DE_TAREA: readonly string[] = ['completed', 'failed', 'killed', 'cancelled', 'stopped']

export const shellSigueEnCurso = (shell: ShellEnSegundoPlano, ahora: number): boolean =>
  ahora - shell.visto < INACTIVIDAD_DE_SHELL_MS

/** Una sola línea; sin el `cd <ruta> &&` que los agentes anteponen y que se come todo el ancho. */
export const etiquetaDeShell = (comando: string | undefined, descripcion = ''): string => {
  const unaLinea = (comando ?? '').replace(/\s+/g, ' ').trim()
  const sinCd = unaLinea.replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+(?=\S)/, '')

  return sinCd || unaLinea || descripcion.replace(/\s+/g, ' ').trim()
}

/** El id de la tarea en segundo plano que un Bash o PowerShell dejó corriendo; null si no dejó ninguna. */
export const tareaLanzadaPor = (salida: unknown): string | null => {
  if (typeof salida !== 'object' || salida === null) {
    return null
  }

  // con `backgroundEndsWithFinalResponse` el motor la mata al cerrar la respuesta y no manda aviso de fin
  const { backgroundTaskId: id, backgroundEndsWithFinalResponse: terminaConLaRespuesta } = salida as Record<
    string,
    unknown
  >

  return typeof id === 'string' && id !== '' && terminaConLaRespuesta !== true ? id : null
}

/** El id de la tarea que el aviso del motor (`<task-notification>`) da por terminada; null si no lo es. */
export const idDeTareaTerminada = (texto: string): string | null => {
  if (!texto.includes('<task-notification>')) {
    return null
  }

  const id = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(texto)?.[1]
  const estado = /<status>\s*([^<\s]+)\s*<\/status>/.exec(texto)?.[1]

  return id && estado && ESTADOS_FINALES_DE_TAREA.includes(estado) ? id : null
}

/** Los shells de la lista de tareas en curso que el motor entrega con cada Stop. */
export const shellsDeLasTareas = (
  tareas: ReadonlyArray<TareaEnSegundoPlano>,
  ahora: number,
): ShellEnSegundoPlano[] =>
  tareas
    .filter(t => t.type === 'shell' && !ESTADOS_FINALES_DE_TAREA.includes(t.status))
    .map(t => ({ id: t.id, comando: etiquetaDeShell(t.command, t.description) || t.id, visto: ahora }))

const normalizar = (ruta: string): string => ruta.replace(/\\/g, '/').replace(/\/+$/, '')

const git = async ($: EngineInterface, cwd: string, args: string[]): Promise<string | null> => {
  const resultado = await $.process.run(['git', ...args], { cwd, timeoutMs: 5000 })

  return resultado.exitCode === 0 ? resultado.stdout.trim() : null
}

export const leerProyecto = async ($: EngineInterface): Promise<Proyecto> => {
  const raiz = await $.session.root()
  const sinGit: Proyecto = { nombre: nombreDe(raiz), rama: null, worktree: null }

  const rutas = await git($, raiz, [
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-dir',
    '--git-common-dir',
  ])
  if (rutas === null) {
    return sinGit
  }

  const [cima, gitDir, comun] = rutas.split(/\r?\n/)
  const rama = await git($, raiz, ['branch', '--show-current'])
  const sha = rama ? null : await git($, raiz, ['rev-parse', '--short', 'HEAD'])
  const esWorktree = !!gitDir && !!comun && normalizar(gitDir) !== normalizar(comun)

  return {
    nombre: comun ? nombreDe(normalizar(comun).replace(/\/\.git$/, '')) : nombreDe(raiz),
    rama: rama || (sha ? `(${sha})` : null),
    worktree: esWorktree ? nombreDe(cima ?? raiz) : null,
  }
}

/** La versión que declara el plugin.json del propio mod; null si no se puede leer (el panel muestra entonces solo el nombre). */
export const versionDelMod = async ($: EngineInterface): Promise<string | null> => {
  try {
    const manifiesto: unknown = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
    const declarada = (manifiesto as { version?: unknown }).version

    return typeof declarada === 'string' ? declarada : null
  } catch {
    return null
  }
}

const REPOSITORIO = 'mixzplit/contexto-lateral'
export const URL_DEL_MANIFIESTO = `https://raw.githubusercontent.com/${REPOSITORIO}/main/.claude-plugin/plugin.json`
export const COMANDO_DE_ACTUALIZACION = 'claude plugin update contexto-lateral@side-context'
export const INTERVALO_DE_CHEQUEO_MS = 24 * 60 * 60 * 1000

const CLAVE_DEL_CHEQUEO = 'chequeo'
const CLAVE_DEL_AVISO = 'avisada'

// Solo MAJOR.MINOR.PATCH: lo que llega de la red se muestra únicamente si tiene exactamente esta forma.
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/

export const esMasNueva = (candidata: string, actual: string): boolean => {
  const nueva = SEMVER.exec(candidata)
  const vigente = SEMVER.exec(actual)

  if (!nueva || !vigente) {
    return false
  }

  for (let i = 1; i <= 3; i += 1) {
    const diferencia = Number(nueva[i]) - Number(vigente[i])

    if (diferencia !== 0) {
      return diferencia > 0
    }
  }

  return false
}

/** La versión que declara el plugin.json de main en GitHub; null si no se pudo leer o no es MAJOR.MINOR.PATCH. */
export const buscarVersionPublicada = async ($: EngineInterface): Promise<string | null> => {
  try {
    const respuesta = await $.http.fetch(URL_DEL_MANIFIESTO)

    if (!respuesta.ok) {
      return null
    }

    const declarada = (JSON.parse(respuesta.text) as { version?: unknown }).version

    return typeof declarada === 'string' && SEMVER.test(declarada) ? declarada : null
  } catch {
    return null
  }
}

/**
 * Claude Code no frena por sí solo el pedido web de un mod: quien definió esta variable para no generar tráfico
 * innecesario espera que tampoco salga este. Vale cualquier valor salvo vacío, `0` o `false`.
 */
const sinTraficoInnecesario = async ($: EngineInterface): Promise<boolean> => {
  const valor = (await $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'))?.trim().toLowerCase()

  return valor !== undefined && valor !== '' && valor !== '0' && valor !== 'false'
}

type Chequeo = { chequeadoEn: number; version: string }

const esChequeo = (valor: unknown): valor is Chequeo =>
  typeof valor === 'object' &&
  valor !== null &&
  typeof (valor as Chequeo).chequeadoEn === 'number' &&
  typeof (valor as Chequeo).version === 'string'

/**
 * La versión publicada si es más nueva que la `propia`; null si no hay, si el aviso está apagado, si el usuario pidió
 * no generar tráfico innecesario o si no se pudo consultar. Consulta como mucho una vez cada INTERVALO_DE_CHEQUEO_MS;
 * una consulta fallida no se recuerda.
 */
export const comprobarVersionNueva = async (
  $: EngineInterface,
  propia: string | null,
  activo: boolean,
): Promise<string | null> => {
  if (!activo || propia === null) {
    return null
  }

  try {
    if (await sinTraficoInnecesario($)) {
      return null
    }

    const ahora = await $.clock.now()
    const guardado = await $.store.get(CLAVE_DEL_CHEQUEO)
    let publicada: string | null

    if (esChequeo(guardado) && ahora >= guardado.chequeadoEn && ahora - guardado.chequeadoEn < INTERVALO_DE_CHEQUEO_MS) {
      publicada = guardado.version
    } else {
      publicada = await buscarVersionPublicada($)

      if (publicada === null) {
        return null
      }

      await $.store.set(CLAVE_DEL_CHEQUEO, { chequeadoEn: ahora, version: publicada })
    }

    return esMasNueva(publicada, propia) ? publicada : null
  } catch {
    return null
  }
}

const avisarUnaVez = async ($: EngineInterface, nueva: string) => {
  if ((await $.store.get(CLAVE_DEL_AVISO)) === nueva) {
    return
  }

  $.ui.toast(`${$.plugin.name}: hay una versión nueva (v${nueva}). El panel dice cómo actualizar.`)
  await $.store.set(CLAVE_DEL_AVISO, nueva)
}

const revisarVersionNueva = async ($: EngineInterface, propia: string | null, activo: boolean) => {
  try {
    const nueva = await comprobarVersionNueva($, propia, activo)
    await update($, versionNueva, () => nueva)

    if (nueva !== null) {
      await avisarUnaVez($, nueva)
    }
  } catch {
    // avisar de una versión nueva nunca debe romper la sesión
  }
}

const refrescarProyecto = async ($: EngineInterface) => {
  try {
    const nuevo = await leerProyecto($)
    const actual = await read($, proyecto)

    if (JSON.stringify(actual) !== JSON.stringify(nuevo)) {
      await update($, proyecto, () => nuevo)
    }
  } catch {
    // sin git o sin permiso: el panel conserva lo último que leyó
  }
}

/** Cuánto se espera a un cuadro agendado antes de darlo por perdido y agendar otro. */
export const PLAZO_DE_UN_CUADRO_MS = PASO_DE_ANIMACION_MS * 10

/**
 * Si el cuadro agendado en `agendadoEn` todavía puede llegar. Pasado el plazo (o si el reloj retrocedió)
 * se lo da por perdido: un hook de otro mod puede negar el temporizador, y entonces el cuadro nunca
 * llega y la animación quedaría congelada hasta un reload.
 */
export const cuadroSigueEnCamino = (agendadoEn: number | null, ahora: number): boolean =>
  agendadoEn !== null && ahora >= agendadoEn && ahora - agendadoEn < PLAZO_DE_UN_CUADRO_MS

/**
 * Cuándo se agendó el cuadro de la animación que está en camino. Cada dibujo de la vista grande agenda
 * uno solo, aunque lo dibujen muchas veces seguidas. Es una variable del módulo: un reload la baja
 * junto con los temporizadores del módulo viejo.
 */
let cuadroAgendadoEn: number | null = null

/**
 * La animación se mantiene sola: dibujar la vista grande con agentes en curso agenda el próximo
 * cuadro, y ese cuadro la dibuja de nuevo. Sin la vista abierta o sin agentes nadie agenda nada,
 * así que una sesión quieta no despierta al motor.
 */
const agendarCuadro = ($: EngineInterface, ahora: number) => {
  if (cuadroSigueEnCamino(cuadroAgendadoEn, ahora)) {
    return
  }

  cuadroAgendadoEn = ahora

  try {
    $.clock.after(PASO_DE_ANIMACION_MS, () => {
      cuadroAgendadoEn = null
      void update($, cuadro, n => n + 1).catch(() => {
        // animar nunca debe romper nada: el próximo dibujo vuelve a agendar
      })
    })
  } catch {
    cuadroAgendadoEn = null
  }
}

const reconciliarAgentes = async ($: EngineInterface) => {
  try {
    const vivos = new Set((await $.agent.list()).map(a => a.id))
    const ahora = await $.clock.now()
    const lista = await read($, agentes)

    if (lista.some(a => !sigueEnCurso(a, vivos, ahora))) {
      await update($, agentes, previa => previa.filter(a => sigueEnCurso(a, vivos, ahora)))
    }
  } catch {
    // sin lectura: la fila se va cuando llegue el aviso de que el agente terminó
  }
}

/** Da de baja al agente y recuerda lo que se sabía de él por si un mensaje lo reanuda. */
const retirarAgente = async ($: EngineInterface, id: string) => {
  try {
    const agente = (await read($, agentes)).find(a => a.id === id)

    if (agente !== undefined && !agente.esWorkflow) {
      const ahora = await $.clock.now()
      await update($, retirados, previos => conRetirado(previos, agente, ahora))
    }
  } catch {
    // sin recuerdo, una reanudación igual se adopta con los datos de la API
  }

  await update($, agentes, lista => lista.filter(a => a.id !== id))
  olvidarActividad(id)

  try {
    // si el mismo agente vuelve (un mensaje lo reanuda), no debe volver ya desplegado
    await update($, abierto, actual => (actual === id ? null : actual))
  } catch {
    // sin esto, a lo sumo vuelve desplegado
  }
}

/** Un agente que da pasos sin figurar en el panel: se lo repone solo si adoptarAgente lo permite. */
const reponerAgente = async (
  $: EngineInterface,
  id: string,
  modelo: string,
  tokens: number,
  ahora: number,
) => {
  const listado = (await $.agent.list()).find(a => a.id === id)
  const retirado = (await read($, retirados)).find(r => r.id === id)
  const nuevo = adoptarAgente({ id, modelo, tokens, ahora, listado, retirado })

  if (nuevo !== null) {
    // dos pasos seguidos pueden llegar juntos: se revisa de nuevo dentro de la escritura
    await update($, agentes, lista =>
      lista.some(a => a.id === id) ? conTokensDeAgente(lista, id, modelo, tokens, ahora) : [...lista, nuevo],
    )
  }
}

/**
 * Con `tareas` (la lista del motor al terminar un turno) la lista de shells pasa a ser esa: es la
 * verdad y corrige lo inferido; sin ella solo se sueltan los vencidos.
 */
const reconciliarShells = async ($: EngineInterface, tareas?: ReadonlyArray<TareaEnSegundoPlano>) => {
  try {
    const ahora = await $.clock.now()
    const siguiente = (previos: ShellEnSegundoPlano[]): ShellEnSegundoPlano[] =>
      tareas === undefined
        ? previos.filter(s => shellSigueEnCurso(s, ahora))
        : shellsDeLasTareas(tareas, ahora)
    const actuales = await read($, shells)

    if (JSON.stringify(siguiente(actuales)) !== JSON.stringify(actuales)) {
      await update($, shells, siguiente)
    }
  } catch {
    // sin lectura: el aviso de fin y el vencimiento siguen cuidando la lista
  }
}

const soltarShell = async ($: EngineInterface, id: string) => {
  try {
    const actuales = await read($, shells)

    if (actuales.some(s => s.id === id)) {
      await update($, shells, previos => previos.filter(s => s.id !== id))
    }
  } catch {
    // sin lectura: la próxima lista de tareas lo da de baja
  }
}

/** `claude mcp list` conecta cada servidor y tarda unos segundos: se lo consulta poco, no en cada redibujado. */
export const REVISION_DE_MCP_MS = 10 * 60 * 1000

const TIEMPO_MAXIMO_DE_MCP_MS = 60 * 1000

const PREFIJO_DE_MCP_DE_PLUGIN = 'plugin:'

/** Lo que viene con Claude Code (los servidores de los plugins y los conectores de claude.ai) no cuenta como de la persona. */
const PREFIJOS_DE_MCP_AJENOS = [PREFIJO_DE_MCP_DE_PLUGIN, 'claude.ai ']

export const esMcpDelUsuario = (nombre: string): boolean =>
  !PREFIJOS_DE_MCP_AJENOS.some(prefijo => nombre.startsWith(prefijo))

/** Los conectores de claude.ai nunca se muestran; los servidores de los plugins, solo si la persona activó la opción. */
export const seMuestraElMcp = (nombre: string, conDePlugins: boolean): boolean =>
  esMcpDelUsuario(nombre) || (conDePlugins && nombre.startsWith(PREFIJO_DE_MCP_DE_PLUGIN))

// «<nombre>: <destino> - <marca> <estado>». La marca (✔, ✘, !) no se compara: según la consola puede llegar deformada.
const LINEA_DE_MCP = /^(.+?): (.*) - \S+ (.+)$/

/**
 * Los servidores que lista `claude mcp list` y que se muestran: los de la persona y, con `conDePlugins`, los de los
 * plugins. Lo que no tiene la forma de una línea (avisos, encabezado) se ignora.
 */
export const servidoresMcp = (salida: string, conDePlugins = false): ServidorMcp[] =>
  salida.split(/\r?\n/).flatMap(linea => {
    const partes = LINEA_DE_MCP.exec(linea.trim())
    const nombre = partes?.[1]

    return partes && nombre && seMuestraElMcp(nombre, conDePlugins)
      ? [{ nombre, conectado: /^Connected\b/.test(partes[3] ?? '') }]
      : []
  })

/**
 * Los servidores que publica el motor y que se muestran, con el mismo criterio que la lista de la consola. El origen
 * `dynamic` (los internos del motor y los de `--mcp-config`) queda afuera: `claude mcp list` tampoco los trae.
 */
export const servidoresDeLaSesion = (
  servidores: ReadonlyArray<{ name: string; scope: string; state: string }>,
  conDePlugins = false,
): ServidorMcp[] =>
  servidores.flatMap(({ name, scope, state }) => {
    if (scope === 'dynamic' || !seMuestraElMcp(name, conDePlugins)) {
      return []
    }

    const marca =
      state === 'pending' ? { estado: 'conectando' as const } : state === 'disabled' ? { estado: 'apagado' as const } : {}

    return [{ nombre: name, conectado: state === 'connected', ...marca }]
  })

const elMotorPublicaMcp = async ($: EngineInterface): Promise<boolean> => {
  try {
    return (await $.state.get({ plugin: 'engine', key: 'servers' })).value !== undefined
  } catch {
    return false
  }
}

/**
 * El respaldo para un motor que no publica sus servidores: se pregunta a `claude mcp list`, que sale con 0 aunque haya
 * servidores caídos. Esa consulta abre conexiones nuevas, así que no ve que se haya caído la de esta sesión. Cualquier
 * falla deja lo último que se leyó. Con CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC no se consulta, porque la
 * comprobación conecta con cada servidor.
 */
const refrescarMcp = async ($: EngineInterface, conDePlugins: boolean) => {
  try {
    if ((await elMotorPublicaMcp($)) || (await sinTraficoInnecesario($))) {
      return
    }

    await update($, mcpConsultando, () => true)

    try {
      const resultado = await $.process.run(['claude', 'mcp', 'list'], { timeoutMs: TIEMPO_MAXIMO_DE_MCP_MS })
      if (resultado.exitCode !== 0) {
        return
      }

      const nuevos = servidoresMcp(resultado.stdout, conDePlugins)
      const actuales = await read($, mcp)

      if (JSON.stringify(actuales) !== JSON.stringify(nuevos)) {
        await update($, mcp, () => nuevos)
      }
    } finally {
      await update($, mcpConsultando, () => false)
    }
  } catch {
    // sin la consulta: el panel conserva lo último que leyó, o no muestra la sección
  }
}

let leyendoMcp = false

/** Una consulta que tarda no se pisa con la siguiente: la periódica espera a que termine la anterior. */
const revisarMcp = async ($: EngineInterface, conDePlugins: boolean) => {
  if (leyendoMcp) {
    return
  }

  leyendoMcp = true
  try {
    await refrescarMcp($, conDePlugins)
  } finally {
    leyendoMcp = false
  }
}

/** `git status` recorre el árbol de trabajo: se lo consulta como mucho una vez por intervalo, y solo si hubo actividad. */
export const REVISION_DE_CAMBIOS_MS = 15 * 1000

const contarLineas = (texto: string): number => texto.split(/\r?\n/).filter(linea => linea.trim() !== '').length

const ROTULO_DE_ARCHIVOS = 'archivos: '
const ETIQUETA_SIN_COMITEAR = ' sin comitear'
const SEPARACION_DE_CAMBIOS = '  '
const etiquetaDeComiteados = (cantidad: number): string => (cantidad === 1 ? ' comiteado' : ' comiteados')

/** «archivos: 5 sin comitear  0 comiteados» va en una línea; si el panel es angosto, «archivos:» va arriba y los números debajo. */
export const cambiosCabenEnUnaLinea = ({ sinComitear, comiteados }: CambiosDeGit, columnas: number): boolean =>
  ROTULO_DE_ARCHIVOS.length +
    `${sinComitear}`.length +
    ETIQUETA_SIN_COMITEAR.length +
    SEPARACION_DE_CAMBIOS.length +
    `${comiteados}`.length +
    etiquetaDeComiteados(comiteados).length <=
  columnas

/**
 * Los archivos sin comitear (los que `git status` da por sucios) y los que cambiaron en commits desde el que había al
 * abrir la sesión. Esa base se reinicia al cambiar de rama: entre ramas la comparación no habla de la sesión.
 * `--no-optional-locks` evita que `git status` tome el lock del índice y le estorbe a quien comitea a la vez.
 * Cualquier falla deja lo último que se leyó.
 */
const refrescarCambios = async ($: EngineInterface) => {
  try {
    const raiz = await $.session.root()
    const cabeza = await git($, raiz, ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'])
    const [sha, rama] = cabeza?.split(/\r?\n/) ?? []

    if (!sha || !rama) {
      return
    }

    const previa = await read($, baseDeCambios)
    const base: BaseDeCambios = previa !== null && previa.rama === rama ? previa : { rama, sha }
    if (base !== previa) {
      await update($, baseDeCambios, () => base)
    }

    const sucios = await git($, raiz, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all'])
    const comiteados = base.sha === sha ? '' : await git($, raiz, ['diff', '--name-only', base.sha, sha])
    if (sucios === null || comiteados === null) {
      return
    }

    const nuevos: CambiosDeGit = { sinComitear: contarLineas(sucios), comiteados: contarLineas(comiteados) }
    const actuales = await read($, cambios)

    if (JSON.stringify(actuales) !== JSON.stringify(nuevos)) {
      await update($, cambios, () => nuevos)
    }
  } catch {
    // sin git o sin permiso: el panel conserva lo último que leyó, o no muestra los números
  }
}

/**
 * Solo consulta si hubo actividad desde la última vez: una sesión quieta no llama a git. La misma marca cubre la rama
 * (un comando del turno puede haberla cambiado) y los archivos, y ninguna consulta demora el cierre del turno.
 */
const revisarCambios = async ($: EngineInterface) => {
  try {
    if (await read($, cambiosPorRevisar)) {
      await update($, cambiosPorRevisar, () => false)
      await Promise.all([refrescarProyecto($), refrescarCambios($)])
    }
  } catch {
    // observar nunca debe romper la sesión
  }
}

const marcarCambiosPorRevisar = async ($: EngineInterface) => {
  try {
    if (!(await read($, cambiosPorRevisar))) {
      await update($, cambiosPorRevisar, () => true)
    }
  } catch {
    // sin la marca: el próximo turno la vuelve a poner
  }
}

/** Con menos que esto la tarjeta de un agente no deja leer ni el modelo ni la descripción. */
const ANCHO_MINIMO_DE_TARJETA = 24
export const ANCHO_MAXIMO_DE_TARJETA = 60
/** Lo que mide, a la izquierda de un nodo, cada nivel del árbol: la guía `│  ` o el codo `├─ `. */
const ANCHO_DE_GUIA = 3

/** El ancho de la tarjeta de un agente según las columnas que hay y lo que le quitan las guías de sus ancestros. */
export const anchoDeTarjeta = (columnas: number, nivel: number): number =>
  Math.max(
    ANCHO_MINIMO_DE_TARJETA,
    Math.min(ANCHO_MAXIMO_DE_TARJETA, columnas - (nivel + 1) * ANCHO_DE_GUIA - 1),
  )

/**
 * Pone la transcripción de un agente (o, sin id, la de la sesión principal) en la vista principal.
 * Dice si el motor la abrió: si no, el motivo queda en la vista, porque un toast se pierde si no se
 * mira justo entonces.
 */
const abrirTranscripcion = async ($: EngineInterface, agentId?: string): Promise<boolean> => {
  try {
    const resultado = await $.ui.view(agentId === undefined ? {} : { agentId })
    await update($, aviso, () =>
      resultado.deny === undefined ? null : `No se pudo abrir la transcripción: ${resultado.deny}`,
    )

    return resultado.deny === undefined
  } catch {
    try {
      await update($, aviso, () => 'No se pudo abrir la transcripción.')
    } catch {
      // sin aviso: no hay nada que reparar
    }

    return false
  }
}

/**
 * Un clic en la tarjeta de un agente: su transcripción si el motor la abre y, si no, su detalle
 * desplegado (otro clic lo pliega). A un agente de workflow no se le pide la transcripción: el motor
 * contesta «no agent under that id», porque ninguna lista lo nombra.
 */
const alPulsarNodo = async ($: EngineInterface, agente: AgenteEnCurso) => {
  try {
    if (agente.esWorkflow) {
      await update($, aviso, () => null)
    } else if (await abrirTranscripcion($, agente.id)) {
      return
    }

    await update($, abierto, actual => (actual === agente.id ? null : agente.id))
  } catch {
    // sin detalle: el próximo clic vuelve a intentarlo
  }
}

/** El aviso mientras se espera a que el motor abra `/workflows`. */
export const AVISO_DE_PEDIDO = 'Pidiendo /workflows al motor… (lo abre cuando la sesión esté libre)'

/** Cuánto se deja ese aviso: el motor suele abrir su vista enseguida, así que no puede quedarse pegado. */
export const PLAZO_DEL_AVISO_DE_PEDIDO_MS = 4000

/**
 * Si ya se le pidió `/workflows` al motor y todavía no contestó. El motor encola un comando de un mod
 * hasta que la sesión está libre, así que el botón puede tardar: sin esto se lo apretaría diez veces.
 */
let pidiendoWorkflows = false

/**
 * Devuelve la vista de agentes a su pestaña del lateral. La vista de workflows del motor se dibuja
 * debajo de la nuestra, que a ventana completa la tapa: hay que dejarle la ventana.
 */
const dejarLaVentana = async ($: EngineInterface) => {
  try {
    await $.ui.close({ id: PANEL_DE_AGENTES })
  } catch {
    // si no se pudo cerrar, el comando se pide igual
  }

  try {
    await $.ui.open(ABRIR_AGENTES)
  } catch {
    // sin la pestaña, se vuelve a abrir con /agentes
  }
}

/**
 * El atajo a la vista de workflows del propio motor, donde se ve el detalle completo de cada agente.
 * Antes deja la ventana (`dejarLaVentana`); si el motor no puede abrir `/workflows`, el motivo queda en
 * el aviso de la pestaña «Agentes».
 */
const abrirWorkflows = async ($: EngineInterface) => {
  if (pidiendoWorkflows) {
    return
  }

  pidiendoWorkflows = true

  try {
    await update($, aviso, () => AVISO_DE_PEDIDO)

    try {
      // el motor abre su vista sin avisar y su comando puede seguir pendiente mientras esa vista está
      // abierta (el dueño la vio abrirse con el aviso todavía puesto): pasado el plazo el aviso se baja solo
      $.clock.after(PLAZO_DEL_AVISO_DE_PEDIDO_MS, () => {
        void update($, aviso, actual => (actual === AVISO_DE_PEDIDO ? null : actual)).catch(() => {
          // sin esto, el aviso se baja con la respuesta del motor
        })
      })
    } catch {
      // sin temporizador, el aviso se baja con la respuesta del motor
    }

    await dejarLaVentana($)
    const resultado = await $.command.run({ command: 'workflows' })
    await update($, aviso, () => (resultado.text ? recortar(`/workflows: ${resultado.text}`, 200) : null))
  } catch (error) {
    const motivo = error instanceof Error && error.message !== '' ? ` (${error.message})` : ''

    try {
      await update($, aviso, () => recortar(`No se pudo abrir /workflows desde acá.${motivo}`, 200))
    } catch {
      // sin aviso: no hay nada que reparar
    }
  } finally {
    pidiendoWorkflows = false
  }
}

export const ANCHO_DEL_PANEL = 44
const ANCHO_MAXIMO_DE_LA_BARRA = 40

const ABRIR = { id: PANEL, title: 'Contexto', columns: ANCHO_DEL_PANEL } as const

/**
 * La pestaña «Agentes»: queda siempre abierta en el lateral, junto a «Contexto» (el motor dibuja las
 * pestañas mientras hay más de un panel abierto).
 */
const ABRIR_AGENTES = { id: PANEL_DE_AGENTES, title: 'Agentes', columns: ANCHO_DEL_PANEL } as const

/** La misma pestaña a ventana completa. Esc la devuelve al lateral: no la cierra, la pestaña se queda. */
const ABRIR_VISTA_GRANDE = { ...ABRIR_AGENTES, placement: 'full' } as const

/** El aviso cuando el motor no concede la ventana completa: no lo dice él, se nota en cómo dibuja el panel. */
export const AVISO_SIN_VENTANA_COMPLETA =
  'No se pudo ver en grande. Suele pasar con texto escrito en el prompt o un diálogo abierto.'

/** Cuánto se espera a que el motor dibuje la vista grande antes de darla por negada. */
export const PLAZO_DE_VENTANA_COMPLETA_MS = 1000

/**
 * «Contexto» va primero, así su pestaña queda a la izquierda. El motor muestra la pestaña más nueva salvo que la
 * persona tenga otra, por eso «Contexto» pide el teclado: al escribir cualquier cosa vuelve solo al prompt. Hasta
 * entonces la flecha arriba y Shift+Tab no llegan al prompt.
 */
const abrirPestanas = async ($: EngineInterface) => {
  // una recarga del mod vuelve a correr esto con los paneles ya abiertos: ahí pedir el teclado pisaría la pestaña
  // que la persona estaba mirando
  let recarga = false

  try {
    recarga = (await $.ui.panes()).some(panel => panel.id === PANEL || panel.id === PANEL_DE_AGENTES)
  } catch {
    // sin la lista, se trata como una sesión nueva
  }

  await $.ui.open(recarga ? ABRIR : { ...ABRIR, focus: true })
  await $.ui.open(ABRIR_AGENTES)
}

/** Cómo dibujó el motor la pestaña «Agentes» desde la última vez que se pulsó «Ver en grande». */
let comoQuedo: 'dock' | 'full' | undefined

/**
 * El botón «Ver en grande». Mientras un panel tiene el teclado (el que se acaba de pulsar), el motor niega la ventana
 * completa y deja «Agentes» escondido detrás: el botón no hacía nada. Cerrar los paneles devuelve el teclado; se
 * reabren en el mismo orden. Con texto en el prompt el motor la niega igual, pero «Agentes» queda a la vista.
 */
const verEnGrande = async ($: EngineInterface) => {
  let conContexto = true

  try {
    conContexto = (await $.ui.panes()).some(panel => panel.id === PANEL)
  } catch {
    // sin la lista, se reabren los dos
  }

  for (const id of [PANEL_DE_AGENTES, PANEL]) {
    try {
      await $.ui.close({ id })
    } catch {
      // si no se pudo cerrar, la vista se pide igual
    }
  }

  if (conContexto) {
    await $.ui.open(ABRIR)
  }

  comoQuedo = undefined

  try {
    await update($, aviso, actual => (actual === AVISO_SIN_VENTANA_COMPLETA ? null : actual))
  } catch {
    // el aviso viejo no impide pedir la vista
  }

  await $.ui.open(ABRIR_VISTA_GRANDE)

  try {
    // sin pantalla completa el motor dibuja `inline`, que también puede ser la vista grande: solo `dock` es un no
    $.clock.after(PLAZO_DE_VENTANA_COMPLETA_MS, () => {
      if (comoQuedo === 'dock') {
        void update($, aviso, () => AVISO_SIN_VENTANA_COMPLETA).catch(() => {
          // sin aviso: no hay nada que reparar
        })
      }
    })
  } catch {
    // sin temporizador no hay aviso
  }
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'contexto',
      description: 'Abre el panel lateral con el contexto, los modelos y los tokens',
    })

    await $.command.register({
      name: 'agentes',
      description: 'Abre la vista de agentes: quién lanzó a quién, en vivo',
    })

    void abrirPestanas($)

    $.clock.every(REVISION_DE_SHELLS_MS, () => {
      void reconciliarShells($)
    })

    // en segundo plano: la consulta tarda unos segundos y no debe demorar el arranque
    const conMcpDePlugins = options.mostrarMcpDePlugins === true
    void revisarMcp($, conMcpDePlugins)
    $.clock.every(REVISION_DE_MCP_MS, () => {
      void revisarMcp($, conMcpDePlugins)
    })

    // en segundo plano: la primera lectura lee el proyecto y fija el commit desde el que se cuentan los de la sesión
    await update($, cambiosPorRevisar, () => true)
    void revisarCambios($)
    $.clock.every(REVISION_DE_CAMBIOS_MS, () => {
      void revisarCambios($)
    })

    try {
      const guardadas = await leerVentanasGuardadas($)
      // lo aprendido en esta sesión manda sobre lo guardado
      await update($, ventanas, previas => ({ ...guardadas, ...previas }))
    } catch {
      // sin memoria entre sesiones: las ventanas se vuelven a aprender
    }

    try {
      const { context, rateLimits } = await $.session.usage()
      await update($, contexto, () => context)
      await update($, limites, () => rateLimits)
      const { version: texto } = await $.session.version()
      await update($, version, () => texto)
      const modelo = await $.session.model()
      await update($, modeloPrincipal, () => modelo)
    } catch {
      // sin lectura inicial: el panel espera a la primera medición
    }

    void revisarCompactacion($)

    const propia = await versionDelMod($)
    await update($, modVersion, () => propia)
    // en segundo plano: la consulta a GitHub no debe demorar el arranque de la sesión
    void revisarVersionNueva($, propia, options.avisarVersionNueva !== false)

    return next(e)
  })

  on('command.run', { command: 'contexto' }, async ($, e) => {
    const ancho = anchoParaTerminal(e.presentation.columns)
    await $.ui.open({ ...ABRIR, columns: ancho })

    return { text: `Panel de contexto abierto (${ancho} columnas).` }
  })

  on('command.run', { command: 'agentes' }, async $ => {
    await $.ui.open(ABRIR_VISTA_GRANDE)

    return { text: 'Vista de agentes abierta. Esc vuelve al panel.' }
  })

  on('session.measure', async ($, e, next) => {
    await update($, contexto, () => e.context)

    // cambiar de modelo o de ajustes mueve la ventana de compactación, y la medición no la trae
    if (e.changed.includes('context')) {
      void revisarCompactacion($)
    }

    if (e.changed.includes('rateLimits')) {
      await update($, limites, () => e.rateLimits)
    }

    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const resultado = await next(e)

    if (resultado.deny === undefined && resultado.agentId !== undefined) {
      const id = resultado.agentId
      const ahora = await $.clock.now()
      const nuevo: AgenteEnCurso = {
        id,
        descripcion: e.description,
        tipo: e.subagentType,
        modelo: resultado.model,
        enSegundoPlano: e.background,
        esWorkflow: e.workflow !== undefined,
        tokens: null,
        visto: ahora,
        padre: e.parentAgentId ?? null,
        corrida: e.workflow?.runId || null,
        inicio: ahora,
      }
      await update($, agentes, lista => [...lista.filter(a => a.id !== id), nuevo])
    }

    return resultado
  })

  on('turn.step', async function* ($, e, next) {
    // de un agente se anota lo que va escribiendo (su tarjeta lo muestra); la sesión principal pasa sin tocarse
    const resultado = e.agentId === undefined ? yield* next(e) : yield* observarPaso(next(e), e.agentId)
    const uso = resultado.usage

    if (uso) {
      try {
        if (e.agentId !== undefined) {
          const id = e.agentId
          const ahora = await $.clock.now()
          const tokens = entradaDelRequest(uso)

          if ((await read($, agentes)).some(a => a.id === id)) {
            await update($, agentes, lista => conTokensDeAgente(lista, id, uso.model, tokens, ahora))
          } else {
            await reponerAgente($, id, uso.model, tokens, ahora)
          }
        } else {
          const ctx = await read($, contexto)

          if (ctx) {
            if ((await read($, ventanas))[uso.model] !== ctx.window) {
              await update($, ventanas, previas => ({ ...previas, [uso.model]: ctx.window }))
            }

            // aparte del `if`: un agente pudo anotarla antes, y eso no la guarda
            await recordarVentana($, uso.model, ctx.window)
          }
        }
      } catch {
        // observar nunca debe romper el turno
      }
    }
  })

  // un agente de workflow no figura en `$.agent.list()`: su ventana solo llega por estos avisos
  on('classic.PostToolUse', async ($, e, next) => {
    await aprenderVentanaDeAgente($, e)

    return next(e)
  })

  on('classic.SubagentStop', async ($, e, next) => {
    await aprenderVentanaDeAgente($, e)
    await retirarAgente($, e.agent_id)
    await reconciliarShells($, e.background_tasks)

    return next(e)
  })

  // La lista del motor es de la sesión (no del subagente): vale igual desde cualquiera de los dos Stop.
  on('classic.Stop', async ($, e, next) => {
    await reconciliarShells($, e.background_tasks)

    return next(e)
  })

  // Lo que llama cada agente (también los de un workflow, que el motor no lista), para mostrarlo en su tarjeta.
  on('tool.call', async ($, e, next) => {
    try {
      if (e.agentId !== undefined) {
        anotarLlamada(e.agentId, resumenDeLlamada(e.tool, { ...e }))
      }
    } catch {
      // observar nunca debe romper la herramienta
    }

    return next(e)
  })

  // Un Bash o PowerShell que dejó una tarea en segundo plano (run_in_background, Ctrl+B o timeout).
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const resultado = await next(e)

    try {
      const id = resultado.deny === undefined ? tareaLanzadaPor(resultado.result) : null

      if (id !== null) {
        const visto = await $.clock.now()
        const comando = etiquetaDeShell(e.command, e.description) || id
        await update($, shells, lista => [...lista.filter(s => s.id !== id), { id, comando, visto }])
      }
    } catch {
      // observar nunca debe romper la herramienta
    }

    return resultado
  })

  // El aviso de fin de una tarea llega como un prompt: se la da de baja sin esperar al próximo Stop.
  on('prompt.submit', async ($, e, next) => {
    const terminada = idDeTareaTerminada(e.text)

    if (terminada !== null) {
      await soltarShell($, terminada)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.usage) {
      const { model, ...uso } = e.usage
      await update($, modelos, lista => acumular(lista, model, uso))

      if (e.agentId === undefined) {
        await update($, modeloPrincipal, () => model)
      }
    }

    const resultado = await next(e)

    // también los agentes editan archivos: cualquier turno avisa que puede haber cambios
    await marcarCambiosPorRevisar($)

    if (e.agentId === undefined) {
      await reconciliarAgentes($)
    }

    return resultado
  })

  // La vista de agentes: el árbol de quién lanzó a quién, en vivo. Vive en su propio panel (la pestaña
  // «Agentes», siempre junto a «Contexto»), que se abre a ventana completa con «Ver en grande» o /agentes.
  on('ui.render', { component: 'Pane', requestId: PANEL_DE_AGENTES }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const enCurso: AgenteEnCurso[] = await read($, agentes)
    const principal: string | null = await read($, modeloPrincipal)
    const conocidas: Record<string, number> = await read($, ventanas)
    // solo esta vista lee el cuadro: por eso la animación no redibuja el panel lateral
    const numeroDeCuadro: number = await read($, cuadro)
    const rueda = ruedaEnCuadro(numeroDeCuadro)
    const nota: string | null = await read($, aviso)
    const idAbierto: string | null = await read($, abierto)
    const ahora = await $.clock.now()
    const columnas = e.props.bodyColumns ?? ANCHO_DEL_PANEL
    const grande = e.props.placement === 'full'

    if (grande) {
      comoQuedo = 'full'
    } else if (e.props.placement === 'dock' && comoQuedo !== 'full') {
      comoQuedo = 'dock'
    }

    const filas = aplanarArbol(armarArbolDeAgentes(enCurso))

    if (enCurso.length > 0) {
      agendarCuadro($, ahora)
    }

    const estados = new Map(enCurso.map(a => [a.id, estadoDeAgente(actividadDe(a.id))] as const))
    const resumen = resumenDeEstados([...estados.values()])
    // solo una tarjeta de agente se despliega: sus guías crecen con ella para que la rama no se corte
    const guiasDeTodas = filas.map(fila =>
      guiasDeNodo(fila, fila.nodo.tipo === 'agente' && fila.nodo.clave === idAbierto),
    )
    // el pulso: un renglón de guía que se enciende y baja por el árbol, como el dato pasando de un nodo al siguiente
    const pulso = indiceDelPulso(numeroDeCuadro, guiasDeTodas.flat())
    const inicios: number[] = []
    let corrido = 0

    for (const guias of guiasDeTodas) {
      inicios.push(corrido)
      corrido += guias.length
    }

    return (
      <Box key="vista-de-agentes" flexDirection="column">
        <Box>
          <Text color="claude" bold>
            Agentes en vivo
          </Text>
          <Text dimColor>{` (${enCurso.length}) `}</Text>
          {enCurso.length > 0 && <Text color="claude">{rueda}</Text>}
        </Box>
        {resumen.length > 0 && (
          <Box>
            {resumen.map(r => (
              <Text key={`resumen:${r.estado}`} color={COLOR_DE_ESTADO[r.estado]}>
                {`${ICONO_DE_ESTADO[r.estado]} ${r.cantidad}  `}
              </Text>
            ))}
          </Box>
        )}
        <Text dimColor>
          {recortar(grande ? 'Tab y Enter, o un clic: ver qué hace el agente' : 'Un clic en un agente: ver qué hace', columnas)}
        </Text>
        {grande ? (
          <Text dimColor>{recortar('Esc: volver al panel', columnas)}</Text>
        ) : (
          <Button key="ver-agentes" onPress={() => verEnGrande($)}>
            Ver en grande
          </Button>
        )}
        {enCurso.some(a => a.esWorkflow) && (
          <Button key="abrir-workflows" onPress={() => abrirWorkflows($)}>
            Abrir /workflows
          </Button>
        )}
        {nota !== null && !(grande && nota === AVISO_SIN_VENTANA_COMPLETA) && <Text color="warning">{nota}</Text>}
        <Text>{' '}</Text>
        <Button key="sesion-principal" plain onPress={() => abrirTranscripcion($)}>
          {'● Sesión principal'}
          {principal !== null && <Text dimColor>{` · ${modeloCorto(principal)}`}</Text>}
        </Button>
        {enCurso.length === 0 && (
          <Box flexDirection="column">
            <Text dimColor>{'  Nada en ejecución por ahora.'}</Text>
            <Text dimColor>{recortar('  Cuando arranque un agente o un workflow, aparece acá.', columnas)}</Text>
          </Box>
        )}
        <Box key="arbol" flexDirection="column" overflowY="scroll">
          {filas.map((fila, indice) => {
            const { nodo } = fila
            const guias = guiasDeTodas[indice] ?? []
            const inicio = inicios[indice] ?? 0
            const desplegado = nodo.tipo === 'agente' && nodo.clave === idAbierto
            const margen = (
              <Box flexDirection="column">
                {guias.map((guia, renglon) => {
                  const encendido = inicio + renglon === pulso

                  return (
                    <Text
                      key={`${nodo.clave}:guia${renglon}`}
                      color={encendido ? 'claude' : undefined}
                      bold={encendido}
                      dimColor={!encendido}
                    >
                      {guia}
                    </Text>
                  )
                })}
              </Box>
            )

            if (nodo.tipo === 'corrida') {
              const desde = Math.min(...nodo.hijos.map(h => h.agente?.inicio ?? h.agente?.visto ?? ahora))
              const nombre = nodo.corrida?.startsWith('wf_') ? ` ${nodo.corrida.slice(0, 11)}` : ''
              const cantidad = `${nodo.hijos.length} agente${nodo.hijos.length === 1 ? '' : 's'}`
              // un punto por agente de la corrida, del color de lo que hace
              const puntos = nodo.hijos
                .slice(0, PUNTOS_DE_UNA_CORRIDA)
                .map(h => (h.agente === null ? 'esperando' : (estados.get(h.agente.id) ?? 'esperando')))

              return (
                <Box key={`fila:${nodo.clave}`}>
                  {margen}
                  <Text color="warning" bold inverse>{` ${ICONO_DE_CORRIDA} workflow${nombre} `}</Text>
                  <Text dimColor>{` ${cantidad} · ${formatearDuracion(ahora - desde)} `}</Text>
                  {puntos.map((estado, punto) => (
                    <Text key={`${nodo.clave}:punto${punto}`} color={COLOR_DE_ESTADO[estado]}>
                      ●
                    </Text>
                  ))}
                </Box>
              )
            }

            const agente = nodo.agente

            if (agente === null) {
              return null
            }

            const estado = estados.get(agente.id) ?? 'esperando'
            const color = colorDeModelo(agente.modelo)
            const ancho = anchoDeTarjeta(columnas, fila.guias.length)
            const interior = ancho - 4
            const pct = porcentajeDeAgente(agente, conocidas)
            const carga = cargaDeAgente(agente.tokens, pct, interior)
            const pastilla = ` ${rueda} ${modeloCorto(agente.modelo)} `
            const tiempo = formatearDuracion(ahora - (agente.inicio ?? agente.visto))
            const etiqueta = recortar(
              etiquetaDeAgente(agente),
              Math.max(0, interior - pastilla.length - tiempo.length - 1),
            )
            const actividad = actividadDe(agente.id)
            const partes = partesDeActividad(actividad, interior)
            const detalleDesplegado = desplegado ? lineasDeDetalle(actividad, interior) : []

            return (
              <Box key={`fila:${nodo.clave}`}>
                {margen}
                <Button key={`nodo:${nodo.clave}`} plain onPress={() => alPulsarNodo($, agente)}>
                  <Box
                    borderStyle={agente.esWorkflow ? 'bold' : 'round'}
                    borderColor={color}
                    borderDimColor={estado === 'esperando'}
                    paddingX={1}
                    flexDirection="column"
                    width={ancho}
                  >
                    <Box justifyContent="space-between">
                      <Box>
                        <Text color={color} bold inverse>
                          {pastilla}
                        </Text>
                        <Text dimColor>{etiqueta}</Text>
                      </Box>
                      <Text dimColor>{tiempo}</Text>
                    </Box>
                    <Box justifyContent="space-between">
                      <Text bold wrap="truncate-end">
                        {recortar(agente.descripcion || agente.tipo, Math.max(1, interior - carga.largo - 1))}
                      </Text>
                      <Box flexShrink={0}>
                        <Text dimColor>{carga.tokens}</Text>
                        {carga.barra !== null && <Text>{' '}</Text>}
                        {carga.barra !== null && <Text color={colorDeContexto(pct ?? 0)}>{carga.barra.llenos}</Text>}
                        {carga.barra !== null && <Text dimColor>{carga.barra.vacios}</Text>}
                        {carga.porcentaje !== '' && (
                          <Text color={colorDeContexto(pct ?? 0)} bold>{` ${carga.porcentaje}`}</Text>
                        )}
                      </Box>
                    </Box>
                    <Box>
                      <Text color={COLOR_DE_ESTADO[estado]} bold>
                        {partes.icono}
                      </Text>
                      <Text dimColor={estado === 'esperando'} wrap="truncate-end">{` ${partes.texto}`}</Text>
                    </Box>
                    {detalleDesplegado.map((linea, renglon) => (
                      <Text
                        key={`${nodo.clave}:detalle${renglon}`}
                        bold={renglon === 0 || renglon === RENGLON_DEL_TITULO_DE_TEXTO}
                        wrap="truncate-end"
                      >
                        {linea === '' ? ' ' : linea}
                      </Text>
                    ))}
                  </Box>
                </Button>
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)

    const medido: Contexto | null = await read($, contexto)
    const ventanaDeCompactacion: number | null = await read($, compactacion)
    const ctx = medido && llenadoDeContexto(medido, ventanaDeCompactacion)
    const lista: ModeloUsado[] = await read($, modelos)
    const texto: string | null = await read($, version)
    const propia: string | null = await read($, modVersion)
    const nueva: string | null = await read($, versionNueva)
    const principal: string | null = await read($, modeloPrincipal)
    const donde: Proyecto | null = await read($, proyecto)
    const cambiosGit: CambiosDeGit | null = await read($, cambios)
    const enCurso: AgenteEnCurso[] = await read($, agentes)
    const conocidas: Record<string, number> = await read($, ventanas)
    const reportados: LimiteDeUso[] = await read($, limites)
    const ahora = await $.clock.now()
    const enSegundoPlano = (await read($, shells)).filter(s => shellSigueEnCurso(s, ahora))
    const delMotor = await read($, mcpDelMotor)
    const servidores: ServidorMcp[] | null = delMotor
      ? servidoresDeLaSesion(delMotor, options.mostrarMcpDePlugins === true)
      : await read($, mcp)
    const consultandoMcp: boolean = await read($, mcpConsultando)
    // el aviso es solo para la primera lectura: con una lista ya dibujada, refrescarla no debe mover el panel
    const primeraLecturaDeMcp = servidores === null && consultandoMcp

    const columnas = e.props.bodyColumns ?? ANCHO_DEL_PANEL
    const cambiosEnUnaLinea = cambiosGit !== null && cambiosCabenEnUnaLinea(cambiosGit, columnas)
    const ancho = Math.max(10, Math.min(ANCHO_MAXIMO_DE_LA_BARRA, columnas - 8))
    const hayLectura = ctx !== null && ctx.percent !== undefined && ctx.tokens !== undefined
    const color = hayLectura ? colorDeContexto(ctx.percent ?? 0) : 'subtle'
    const barra = armarBarra(hayLectura ? (ctx.percent ?? 0) : 0, ancho)

    const entrada = lista.reduce((suma, m) => suma + m.entrada, 0)
    const salida = lista.reduce((suma, m) => suma + m.salida, 0)
    const cache = lista.reduce((suma, m) => suma + m.cache, 0)

    // Acoplado, el panel llena el alto para que el espaciador empuje las cuotas al fondo; en línea, el marco se ajusta al contenido.
    const altoCompleto = e.props.placement === 'dock' ? { minHeight: e.props.scroll.bodyRows } : {}

    return (
      <Box key="panel" flexDirection="column" {...altoCompleto}>
        {/* una fila de aire: con la pestaña «Agentes» abierta, las pestañas quedan justo encima del logo */}
        <Text>{' '}</Text>
        <Box>
          <Box flexDirection="column">
            <Text color="claude">{' ▐▛███▜▌'}</Text>
            <Text color="claude">{'▝▜█████▛▘'}</Text>
            <Text color="claude">{'  ▘▘ ▝▝'}</Text>
          </Box>
          <Box flexDirection="column">
            <Text bold>{'  Claude Code'}</Text>
            <Text dimColor>{texto ? `  v${numeroDeVersion(texto)}` : '  versión sin leer'}</Text>
            <Text color={principal ? colorDeModelo(principal) : 'subtle'}>
              {principal ? `  ${modeloCorto(principal)}` : '  modelo sin leer'}
            </Text>
          </Box>
        </Box>

        <Text dimColor>{recortar(propia ? `${$.plugin.name} v${propia}` : $.plugin.name, columnas)}</Text>
        {nueva !== null && (
          <Box flexDirection="column">
            <Text color="warning" bold>{`Versión nueva: v${nueva}`}</Text>
            <Text dimColor>{`Actualizar: ${COMANDO_DE_ACTUALIZACION}`}</Text>
            <Text dimColor>Se aplica al reiniciar.</Text>
          </Box>
        )}

        <Text bold>{'\n'}Contexto</Text>
        <Box>
          <Text color={color}>{barra.llenos}</Text>
          <Text dimColor>{barra.vacios}</Text>
          <Text color={color} bold>
            {hayLectura ? ` ${ctx.percent}%` : ' --'}
          </Text>
        </Box>
        <Text dimColor>
          {hayLectura
            ? `${formatear(ctx.tokens ?? 0)} de ${formatear(ctx.window)} tokens`
            : 'Esperando la primera respuesta…'}
        </Text>

        <Text bold>{'\n'}Modelos</Text>
        {lista.length === 0 && <Text dimColor>Sin turnos todavía.</Text>}
        {lista.map(m => (
          <Box key={m.id} flexDirection="column">
            <Box>
              <Text color={colorDeModelo(m.id)} bold>
                ● {modeloCorto(m.id)}
              </Text>
              <Text dimColor> ×{m.turnos}</Text>
            </Box>
            <Text dimColor>
              {'  '}↑{formatear(m.entrada)} ↓{formatear(m.salida)} ⟳{formatear(m.cache)}
            </Text>
          </Box>
        ))}

        <Text bold>{'\n'}Tokens consumidos</Text>
        <Text>
          ↑ {formatear(entrada)} ↓ {formatear(salida)} ⟳ {formatear(cache)}
        </Text>
        <Text dimColor>↑ entrada ↓ salida ⟳ caché leída</Text>
        <Text dimColor>Cuenta desde que cargó el panel.</Text>

        <Text bold>{'\n'}Proyecto</Text>
        {donde === null ? (
          <Text dimColor>Leyendo…</Text>
        ) : (
          <Box flexDirection="column">
            <Text>{recortar(donde.nombre, columnas)}</Text>
            <Text dimColor>{recortar(`rama: ${donde.rama ?? 'sin git'}`, columnas)}</Text>
            {donde.worktree !== null && (
              <Text dimColor>{recortar(`worktree: ${donde.worktree}`, columnas)}</Text>
            )}
            {cambiosGit !== null && (
              <Box flexDirection="column">
                {!cambiosEnUnaLinea && <Text dimColor>{ROTULO_DE_ARCHIVOS.trimEnd()}</Text>}
                <Box>
                  {cambiosEnUnaLinea && <Text dimColor>{ROTULO_DE_ARCHIVOS}</Text>}
                  <Text
                    color={cambiosGit.sinComitear > 0 ? 'error' : undefined}
                    dimColor={cambiosGit.sinComitear === 0}
                    bold={cambiosGit.sinComitear > 0}
                  >
                    {`${cambiosGit.sinComitear}`}
                  </Text>
                  <Text dimColor>{ETIQUETA_SIN_COMITEAR}</Text>
                  <Text>{SEPARACION_DE_CAMBIOS}</Text>
                  <Text
                    color={cambiosGit.comiteados > 0 ? 'success' : undefined}
                    dimColor={cambiosGit.comiteados === 0}
                    bold={cambiosGit.comiteados > 0}
                  >
                    {`${cambiosGit.comiteados}`}
                  </Text>
                  <Text dimColor>{etiquetaDeComiteados(cambiosGit.comiteados)}</Text>
                </Box>
              </Box>
            )}
          </Box>
        )}

        {(primeraLecturaDeMcp || (servidores !== null && servidores.length > 0)) && (
          <Box flexDirection="column">
            <Text bold>{'\n'}MCP</Text>
            {primeraLecturaDeMcp && <Text dimColor>Consultando estados…</Text>}
            {(servidores ?? []).map(s => (
              <Box key={s.nombre}>
                <Text
                  color={s.estado ? undefined : s.conectado ? 'success' : 'error'}
                  dimColor={s.estado !== undefined}
                  bold={s.estado === undefined}
                >
                  {s.estado === 'conectando' ? '… ' : s.estado === 'apagado' ? '○ ' : s.conectado ? '✔ ' : '✘ '}
                </Text>
                <Text wrap="truncate-end">{recortar(s.nombre, Math.max(1, columnas - 2))}</Text>
              </Box>
            ))}
          </Box>
        )}

        {enCurso.length > 0 && (
          <Box flexDirection="column">
            <Text bold>{`\nAgentes en curso (${enCurso.length})`}</Text>
            {enCurso.map(a => {
              const pct = porcentajeDeAgente(a, conocidas)
              const ventana = conocidas[a.modelo]
              const mini = armarBarra(pct ?? 0, Math.max(8, Math.floor(ancho / 2)))

              return (
                <Box key={a.id} flexDirection="column">
                  <Text color={colorDeModelo(a.modelo)} bold>
                    {`● ${modeloCorto(a.modelo)}${a.esWorkflow ? ' [workflow]' : a.enSegundoPlano ? ' [2º plano]' : ''}`}
                  </Text>
                  <Text dimColor>{recortar(`  ${a.descripcion || a.tipo}`, columnas)}</Text>
                  {pct !== null && a.tokens !== null ? (
                    <Box>
                      <Text>{'  '}</Text>
                      <Text color={colorDeContexto(pct)}>{mini.llenos}</Text>
                      <Text dimColor>{mini.vacios}</Text>
                      <Text color={colorDeContexto(pct)} bold>{` ${pct}%`}</Text>
                    </Box>
                  ) : null}
                  <Text dimColor>
                    {a.tokens === null
                      ? '  contexto: esperando el primer paso'
                      : ventana
                        ? `  ${formatear(a.tokens)} de ${formatear(ventana)} tokens`
                        : `  ${formatear(a.tokens)} tokens · ventana sin dato`}
                  </Text>
                </Box>
              )
            })}
            {enCurso.some(a => a.tokens !== null && !conocidas[a.modelo]) && (
              <Box flexDirection="column">
                <Text dimColor>{`\n${recortar('Sin barra: ventana del modelo sin dato.', columnas)}`}</Text>
                <Text dimColor>{recortar('Llega con su primera herramienta.', columnas)}</Text>
              </Box>
            )}
            <Button key="ver-agentes" onPress={() => verEnGrande($)}>
              Ver en grande
            </Button>
          </Box>
        )}

        {enSegundoPlano.length > 0 && (
          <Box flexDirection="column">
            <Text bold>{`\nShells en segundo plano (${enSegundoPlano.length})`}</Text>
            {enSegundoPlano.map(s => (
              <Box key={s.id}>
                <Text color="success" bold>
                  {'● '}
                </Text>
                <Text dimColor wrap="truncate-end">
                  {recortar(s.comando, Math.max(1, columnas - 2))}
                </Text>
              </Box>
            ))}
          </Box>
        )}

        <Box flexGrow={1} />

        <Box flexDirection="column">
          <Text bold>{'\n'}Cuotas de uso</Text>
          {reportados.length === 0 ? (
            <Box flexDirection="column">
              <Text dimColor>Se completa con la primera respuesta.</Text>
              <Text dimColor>Solo en cuentas con suscripción.</Text>
            </Box>
          ) : (
            ventanasDeUso(reportados).map(({ etiqueta, limite }) => {
              const vencida = limite !== null && ventanaVencida(limite.resetsAt, ahora)
              const reinicio = limite?.resetsAt ? textoDeReinicio(limite.resetsAt, ahora) : null
              const aviso =
                limite === null
                  ? ' · sin dato'
                  : reinicio === null
                    ? ''
                    : ` · ${vencida ? 'reinició' : 'reinicia'} ${reinicio}`
              const colorDeCuota =
                limite === null || vencida ? 'subtle' : colorDeContexto(limite.percentUsed)
              const fina = armarBarra(limite?.percentUsed ?? 0, ancho, GLIFOS_FINOS)

              return (
                <Box key={etiqueta} flexDirection="column">
                  <Box>
                    <Text bold>{etiqueta}</Text>
                    <Text dimColor>{recortar(aviso, Math.max(0, columnas - etiqueta.length))}</Text>
                  </Box>
                  <Box>
                    <Text color={colorDeCuota}>{fina.llenos}</Text>
                    <Text dimColor>{fina.vacios}</Text>
                    <Text color={colorDeCuota} bold>
                      {limite === null ? ' --' : ` ${Math.round(limite.percentUsed)}%`}
                    </Text>
                  </Box>
                </Box>
              )
            })
          )}
        </Box>
      </Box>
    )
  })
}
