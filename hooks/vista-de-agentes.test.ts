import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgenteEnCurso } from '../types'
import {
  ACTIVIDAD_VACIA,
  ALTO_DE_DETALLE,
  ALTO_DE_TARJETA,
  ANCHO_DEL_MEDIDOR,
  ANCHO_MAXIMO_DE_TARJETA,
  ANCHO_PARA_EL_MEDIDOR,
  COLA_DE_TEXTO,
  COLOR_DE_ESTADO,
  CUADROS_POR_RENGLON_DEL_PULSO,
  AVISO_DE_PEDIDO,
  AVISO_SIN_VENTANA_COMPLETA,
  PLAZO_DE_VENTANA_COMPLETA_MS,
  ICONO_DE_CORRIDA,
  ICONO_DE_ESTADO,
  PLAZO_DEL_AVISO_DE_PEDIDO_MS,
  LINEAS_DE_LLAMADAS,
  LINEAS_DE_TEXTO,
  LLAMADAS_RECORDADAS,
  PASO_DE_ANIMACION_MS,
  PLAZO_DE_UN_CUADRO_MS,
  RENGLON_DEL_TITULO_DE_TEXTO,
  SIN_ACTIVIDAD,
  altoDeNodo,
  anchoDeTarjeta,
  acortarRuta,
  aplanarArbol,
  armarArbolDeAgentes,
  cargaDeAgente,
  conLlamada,
  conPensando,
  conTexto,
  cuadroSigueEnCamino,
  envolver,
  estadoDeAgente,
  etiquetaDeAgente,
  finalDe,
  formatearDuracion,
  guiasDeNodo,
  indiceDelPulso,
  lineaDeActividad,
  lineasDeDetalle,
  partesDeActividad,
  resumenDeEstados,
  resumenDeLlamada,
  ruedaEnCuadro,
} from './register'
import type { FilaDeArbol } from './register'

const agente = (id: string, resto: Partial<AgenteEnCurso> = {}): AgenteEnCurso => ({
  id,
  descripcion: `tarea ${id}`,
  tipo: 'general-purpose',
  modelo: 'claude-haiku-4-5',
  enSegundoPlano: false,
  esWorkflow: false,
  tokens: null,
  visto: 0,
  padre: null,
  corrida: null,
  inicio: 0,
  ...resto,
})

const delWorkflow = (id: string, corrida: string) => agente(id, { esWorkflow: true, corrida })

describe('árbol de agentes', () => {
  test('un agente cuelga del que lo lanzó y los demás, de la sesión principal', () => {
    const arbol = armarArbolDeAgentes([
      agente('a'),
      agente('b', { padre: 'a' }),
      agente('c', { padre: 'b' }),
      agente('d'),
    ])

    expect(arbol.map(n => n.clave)).toEqual(['a', 'd'])
    expect(arbol[0]?.hijos.map(n => n.clave)).toEqual(['b'])
    expect(arbol[0]?.hijos[0]?.hijos.map(n => n.clave)).toEqual(['c'])
  })

  test('si el padre ya terminó, el agente cuelga de la sesión principal', () => {
    const arbol = armarArbolDeAgentes([agente('b', { padre: 'ya-terminado' }), agente('c', { padre: 'c' })])

    // un agente que dice ser su propio padre tampoco se pierde
    expect(arbol.map(n => n.clave)).toEqual(['b', 'c'])
  })

  test('lo que dejó una versión anterior, sin padre ni corrida ni inicio, también se dibuja', () => {
    const viejo: AgenteEnCurso = {
      id: 'x',
      descripcion: 'de antes',
      tipo: 'Explore',
      modelo: 'claude-haiku-4-5',
      enSegundoPlano: true,
      esWorkflow: false,
      tokens: 10,
      visto: 5,
    }

    expect(armarArbolDeAgentes([viejo]).map(n => n.clave)).toEqual(['x'])
  })

  test('los agentes de una misma corrida de workflow cuelgan de un nodo de corrida', () => {
    const arbol = armarArbolDeAgentes([
      agente('a'),
      delWorkflow('w1', 'wf_uno'),
      agente('b'),
      delWorkflow('w2', 'wf_uno'),
      delWorkflow('w3', 'wf_dos'),
    ])

    // el grupo ocupa el lugar de su primer miembro
    expect(arbol.map(n => [n.tipo, n.clave])).toEqual([
      ['agente', 'a'],
      ['corrida', 'raiz/corrida:wf_uno'],
      ['agente', 'b'],
      ['corrida', 'raiz/corrida:wf_dos'],
    ])
    expect(arbol[1]?.corrida).toBe('wf_uno')
    expect(arbol[1]?.hijos.map(n => n.clave)).toEqual(['w1', 'w2'])
  })

  test('un workflow sin id de corrida igual se agrupa', () => {
    const arbol = armarArbolDeAgentes([agente('w1', { esWorkflow: true, corrida: '' }), agente('w2', { esWorkflow: true })])

    expect(arbol).toHaveLength(1)
    expect(arbol[0]?.tipo).toBe('corrida')
    expect(arbol[0]?.hijos).toHaveLength(2)
  })

  test('un ciclo de padres no hace desaparecer a nadie', () => {
    const arbol = armarArbolDeAgentes([agente('a', { padre: 'b' }), agente('b', { padre: 'a' })])

    expect(aplanarArbol(arbol).map(f => f.nodo.clave).sort()).toEqual(['a', 'b'])
  })
})

describe('guías del árbol', () => {
  const fila = (filas: FilaDeArbol[], posicion: number): FilaDeArbol => filas[posicion] as FilaDeArbol

  test('el codo del último hermano cierra la rama; los demás la dejan abierta', () => {
    const filas = aplanarArbol(
      armarArbolDeAgentes([agente('a'), agente('b', { padre: 'a' }), agente('c', { padre: 'a' }), agente('d')]),
    )

    expect(filas.map(f => f.nodo.clave)).toEqual(['a', 'b', 'c', 'd'])
    expect(filas.map(f => f.esUltimo)).toEqual([false, false, true, true])
    expect(filas.map(f => f.guias)).toEqual([[], [true], [true], []])

    expect(guiasDeNodo(fila(filas, 0))).toEqual(['│  ', '├─ ', '│  ', '│  ', '│  '])
    expect(guiasDeNodo(fila(filas, 1))).toEqual(['│  │  ', '│  ├─ ', '│  │  ', '│  │  ', '│  │  '])
    expect(guiasDeNodo(fila(filas, 2))).toEqual(['│  │  ', '│  └─ ', '│     ', '│     ', '│     '])
    expect(guiasDeNodo(fila(filas, 3))).toEqual(['│  ', '└─ ', '   ', '   ', '   '])
  })

  test('una tarjeta desplegada alarga sus guías con su detalle sin cortar la rama de sus hermanos', () => {
    const filas = aplanarArbol(armarArbolDeAgentes([agente('a'), agente('b')]))
    const [primera, segunda] = [fila(filas, 0), fila(filas, 1)]

    expect(altoDeNodo(primera.nodo, true)).toBe(ALTO_DE_TARJETA + ALTO_DE_DETALLE)
    expect(guiasDeNodo(primera, true)).toHaveLength(ALTO_DE_TARJETA + ALTO_DE_DETALLE)
    // la primera no es la última: su guía baja por todo el detalle hasta llegar a su hermana
    expect(guiasDeNodo(primera, true).slice(2).every(g => g === '│  ')).toBe(true)
    // la última cierra la rama y su detalle queda sin guía
    expect(guiasDeNodo(segunda, true).slice(2).every(g => g === '   ')).toBe(true)
    // plegada, vuelve a su alto de siempre
    expect(guiasDeNodo(primera)).toHaveLength(ALTO_DE_TARJETA)
  })

  test('una corrida ocupa una sola línea y sus agentes cuelgan de ella', () => {
    const filas = aplanarArbol(armarArbolDeAgentes([delWorkflow('w1', 'wf_x'), delWorkflow('w2', 'wf_x')]))

    expect(filas.map(f => f.nodo.tipo)).toEqual(['corrida', 'agente', 'agente'])
    expect(altoDeNodo(fila(filas, 0).nodo)).toBe(1)
    expect(altoDeNodo(fila(filas, 1).nodo)).toBe(ALTO_DE_TARJETA)
    expect(guiasDeNodo(fila(filas, 0))).toEqual(['└─ '])
    expect(guiasDeNodo(fila(filas, 1))).toEqual(['   │  ', '   ├─ ', '   │  ', '   │  ', '   │  '])
    expect(guiasDeNodo(fila(filas, 2))).toEqual(['   │  ', '   └─ ', '      ', '      ', '      '])
  })

  test('toda fila reparte tantos renglones de guía como alto tiene su nodo', () => {
    const filas = aplanarArbol(
      armarArbolDeAgentes([agente('a'), agente('b', { padre: 'a' }), delWorkflow('w', 'wf_x')]),
    )

    for (const f of filas) {
      expect(guiasDeNodo(f)).toHaveLength(altoDeNodo(f.nodo))
    }
  })
})

describe('formato de la vista de agentes', () => {
  test('la duración se lee en segundos, minutos u horas', () => {
    expect(formatearDuracion(0)).toBe('0s')
    expect(formatearDuracion(12_900)).toBe('12s')
    expect(formatearDuracion(185_000)).toBe('3m 05s')
    expect(formatearDuracion(3_720_000)).toBe('1h 02m')
    expect(formatearDuracion(-5000)).toBe('0s')
  })

  test('la rueda da una vuelta completa y vuelve a empezar', () => {
    const vuelta = Array.from({ length: 10 }, (_, i) => ruedaEnCuadro(i))

    expect(new Set(vuelta).size).toBe(10)
    expect(ruedaEnCuadro(10)).toBe(ruedaEnCuadro(0))
    expect(ruedaEnCuadro(-1)).toBe(ruedaEnCuadro(9))
  })

  test('la tarjeta se achica con cada nivel y no pasa de sus topes', () => {
    expect(anchoDeTarjeta(300, 0)).toBe(ANCHO_MAXIMO_DE_TARJETA)
    expect(anchoDeTarjeta(50, 0)).toBe(46)
    expect(anchoDeTarjeta(50, 3)).toBe(37)
    expect(anchoDeTarjeta(30, 5)).toBe(24)
  })

  test('acortar una ruta deja los dos últimos tramos y no toca lo que ya entra', () => {
    expect(acortarRuta('src/index.ts')).toBe('src/index.ts')
    // las barras invertidas de Windows se vuelven barras, y una ruta que ya entra no se acorta
    expect(acortarRuta('C:\\a\\b\\c\\hooks\\register.tsx')).toBe('C:/a/b/c/hooks/register.tsx')
    expect(acortarRuta('C:\\a\\b\\c\\d\\e\\hooks\\register.tsx', 20)).toBe('…/hooks/register.tsx')
    expect(acortarRuta('/home/persona/proyecto/hooks/register.tsx', 20)).toBe('…/hooks/register.tsx')
    // si quedarse con dos tramos no ahorra nada, se deja como está
    expect(acortarRuta('carpeta-larga/archivo-largo.tsx', 10)).toBe('carpeta-larga/archivo-largo.tsx')
    // el límite es del llamador
    expect(acortarRuta('uno/dos/tres', 5)).toBe('…/dos/tres')
  })

  test('un cuadro agendado se da por perdido pasado el plazo o si el reloj retrocede', () => {
    expect(cuadroSigueEnCamino(null, 1000)).toBe(false)
    expect(cuadroSigueEnCamino(1000, 1000)).toBe(true)
    expect(cuadroSigueEnCamino(1000, 1000 + PLAZO_DE_UN_CUADRO_MS - 1)).toBe(true)
    // un hook ajeno pudo negar el temporizador: pasado el plazo se agenda otro en lugar de quedar congelado
    expect(cuadroSigueEnCamino(1000, 1000 + PLAZO_DE_UN_CUADRO_MS)).toBe(false)
    expect(cuadroSigueEnCamino(1000, 999)).toBe(false)
  })

  test('la etiqueta distingue un workflow de un agente en segundo plano', () => {
    expect(etiquetaDeAgente(agente('a'))).toBe('')
    expect(etiquetaDeAgente(agente('a', { enSegundoPlano: true }))).toBe(' [2º plano]')
    expect(etiquetaDeAgente(agente('a', { esWorkflow: true, enSegundoPlano: true }))).toBe(' [workflow]')
  })
})

describe('actividad de los agentes', () => {
  test('lo que escribe se junta en una sola línea y solo se recuerda el final', () => {
    const a = conTexto(conTexto(ACTIVIDAD_VACIA, 'Hola\n'), '  mundo')

    expect(a.texto).toBe('Hola mundo')
    expect(a.ultimo).toBe('texto')

    const larga = conTexto(ACTIVIDAD_VACIA, `${'x'.repeat(COLA_DE_TEXTO * 2)}FIN`)
    expect(larga.texto).toHaveLength(COLA_DE_TEXTO)
    expect(larga.texto.endsWith('FIN')).toBe(true)
  })

  test('las llamadas a herramientas se recuerdan hasta un tope, la más nueva al final', () => {
    let a = ACTIVIDAD_VACIA

    for (let i = 1; i <= LLAMADAS_RECORDADAS + 2; i += 1) {
      a = conLlamada(a, `Bash: ${i}`)
    }

    expect(a.llamadas).toHaveLength(LLAMADAS_RECORDADAS)
    expect(a.llamadas.at(-1)).toBe(`Bash: ${LLAMADAS_RECORDADAS + 2}`)
    expect(a.ultimo).toBe('herramienta')
    expect(conPensando(a).ultimo).toBe('pensando')
    // escribir o pensar no borra lo que ya llamó
    expect(conTexto(a, 'hola').llamadas).toEqual(a.llamadas)
    expect(conPensando(a).llamadas).toEqual(a.llamadas)
  })

  test('el resumen de una llamada dice la herramienta y lo más claro de su entrada', () => {
    expect(resumenDeLlamada('Bash', { command: 'git   status\n' })).toBe('Bash: git status')
    // el `cd <ruta> &&` con que los agentes empiezan un shell no tapa el comando de verdad
    expect(resumenDeLlamada('Bash', { command: 'cd "C:/mi carpeta/proyecto" && git status' })).toBe('Bash: git status')
    expect(resumenDeLlamada('PowerShell', { command: 'cd C:\\trabajo; Get-ChildItem' })).toBe('PowerShell: Get-ChildItem')
    // un cd solo es el comando; y ese trato es solo de un shell
    expect(resumenDeLlamada('Bash', { command: 'cd /tmp' })).toBe('Bash: cd /tmp')
    expect(resumenDeLlamada('mcp__servidor__ejecutar', { command: 'cd /tmp && ls' })).toBe(
      'mcp__servidor__ejecutar: cd /tmp && ls',
    )
    expect(resumenDeLlamada('Read', { file_path: 'src/index.ts', limit: 20 })).toBe('Read: src/index.ts')
    // una ruta larga se queda con lo que identifica al archivo; una corta, tal cual
    expect(resumenDeLlamada('Read', { file_path: 'C:\\trabajo\\mi proyecto\\ClaudeMods\\hooks\\register.tsx' })).toBe(
      'Read: …/hooks/register.tsx',
    )
    expect(resumenDeLlamada('Glob', { path: 'src\\hooks' })).toBe('Glob: src/hooks')
    // de un Grep importa más el patrón que la carpeta
    expect(resumenDeLlamada('Grep', { pattern: 'TODO', path: 'src' })).toBe('Grep: TODO')
    expect(resumenDeLlamada('mcp__servidor__ping', {})).toBe('mcp__servidor__ping')
    // un campo vacío o que no es texto no cuenta
    expect(resumenDeLlamada('Bash', { command: '', description: 'listar' })).toBe('Bash: listar')
    expect(resumenDeLlamada('Bash', { command: 42 })).toBe('Bash')
    expect(resumenDeLlamada('Bash', { command: 'a'.repeat(200) })).toHaveLength(80)
  })

  test('la línea de actividad dice lo último que hizo el agente y cabe en la tarjeta', () => {
    expect(lineaDeActividad(undefined, 30)).toBe(SIN_ACTIVIDAD)
    expect(lineaDeActividad(ACTIVIDAD_VACIA, 30)).toBe(SIN_ACTIVIDAD)
    expect(lineaDeActividad(conPensando(ACTIVIDAD_VACIA), 30)).toBe('… pensando')
    expect(lineaDeActividad(conLlamada(ACTIVIDAD_VACIA, 'Bash: git status'), 30)).toBe('▸ Bash: git status')
    expect(lineaDeActividad(conLlamada(ACTIVIDAD_VACIA, 'Bash: '.padEnd(100, 'x')), 30)).toHaveLength(30)

    const escribiendo = lineaDeActividad(
      conTexto(ACTIVIDAD_VACIA, 'una frase bastante larga que sigue y sigue'),
      20,
    )
    expect(escribiendo).toHaveLength(20)
    // se ve el final, que es lo más nuevo
    expect(escribiendo.startsWith('≡ …')).toBe(true)
    expect(escribiendo.endsWith('y sigue')).toBe(true)
  })

  test('el final de un texto lleva una elipsis solo si se cortó', () => {
    expect(finalDe('corto', 10)).toBe('corto')
    expect(finalDe('0123456789', 10)).toBe('0123456789')
    expect(finalDe('0123456789', 6)).toBe('…56789')
  })

  test('el texto se envuelve por palabras y se queda con las últimas líneas', () => {
    expect(envolver('uno dos tres cuatro cinco', 10, 5)).toEqual(['uno dos', 'tres', 'cuatro', 'cinco'])
    expect(envolver('uno dos tres cuatro cinco', 10, 2)).toEqual(['cuatro', 'cinco'])
    expect(envolver('', 10, 3)).toEqual([])
    // una palabra más larga que la línea se corta en lugar de desbordarla
    expect(envolver('supercalifragilistico', 8, 3)).toEqual(['supercal'])
  })

  test('el detalle ocupa siempre las mismas líneas, con o sin actividad', () => {
    const vacio = lineasDeDetalle(undefined, 30)

    expect(vacio).toHaveLength(ALTO_DE_DETALLE)
    expect(vacio[0]).toBe('Últimas llamadas')
    expect(vacio[1]).toBe('(ninguna todavía)')
    expect(vacio[RENGLON_DEL_TITULO_DE_TEXTO]).toBe('Lo último que escribió')
    expect(vacio[RENGLON_DEL_TITULO_DE_TEXTO + 1]).toBe('(nada todavía)')

    let a = conTexto(ACTIVIDAD_VACIA, 'palabra '.repeat(200))

    for (const llamada of ['Bash: a', 'Read: b', 'Grep: c', 'Edit: d']) {
      a = conLlamada(a, llamada)
    }

    const lleno = lineasDeDetalle(a, 20)

    expect(lleno).toHaveLength(ALTO_DE_DETALLE)
    // solo caben las últimas tres llamadas, de la más vieja a la más nueva
    expect(lleno.slice(1, 1 + LINEAS_DE_LLAMADAS)).toEqual(['Read: b', 'Grep: c', 'Edit: d'])
    expect(lleno.slice(RENGLON_DEL_TITULO_DE_TEXTO + 1)).toHaveLength(LINEAS_DE_TEXTO)
    expect(lleno.every(linea => linea.length <= 20)).toBe(true)

    // con lo escrito hasta el tope de lo que se recuerda, la primera línea avisa que empezó antes
    const cortado = lineasDeDetalle(conTexto(ACTIVIDAD_VACIA, 'palabra '.repeat(200)), 250)
    expect(cortado[RENGLON_DEL_TITULO_DE_TEXTO + 1]?.startsWith('…')).toBe(true)
    expect(lineasDeDetalle(conTexto(ACTIVIDAD_VACIA, 'poco texto'), 250)[RENGLON_DEL_TITULO_DE_TEXTO + 1]).toBe('poco texto')
  })
})

describe('diseño de la vista de agentes', () => {
  test('el estado de un agente sale de lo último que hizo', () => {
    expect(estadoDeAgente(undefined)).toBe('esperando')
    expect(estadoDeAgente(ACTIVIDAD_VACIA)).toBe('esperando')
    expect(estadoDeAgente(conTexto(ACTIVIDAD_VACIA, 'a'))).toBe('escribiendo')
    expect(estadoDeAgente(conLlamada(ACTIVIDAD_VACIA, 'Bash: ls'))).toBe('herramienta')
    expect(estadoDeAgente(conPensando(ACTIVIDAD_VACIA))).toBe('pensando')
  })

  test('cada estado tiene su ícono y su color, y no se repite ninguno', () => {
    const estados = ['escribiendo', 'herramienta', 'pensando', 'esperando'] as const

    expect(new Set(estados.map(e => ICONO_DE_ESTADO[e])).size).toBe(4)
    expect(new Set(estados.map(e => COLOR_DE_ESTADO[e])).size).toBe(4)
  })

  test('los íconos no salen de los bloques que la terminal dibuja como emoji, de doble ancho', () => {
    // `✎` (U+270E) y `⚙` (U+2699) se veían a doble ancho y se comían el espacio siguiente: los bloques de
    // símbolos varios (U+2600-26FF) y de dingbats (U+2700-27BF) quedan fuera
    const iconos = [...Object.values(ICONO_DE_ESTADO), ICONO_DE_CORRIDA]

    for (const icono of iconos) {
      const punto = icono.codePointAt(0) ?? 0

      expect(icono).toHaveLength(1)
      expect(punto < 0x2600 || punto > 0x27bf).toBe(true)
    }
  })

  test('el resumen cuenta por estado, en un orden fijo y sin los estados vacíos', () => {
    expect(resumenDeEstados([])).toEqual([])
    expect(resumenDeEstados(['esperando', 'herramienta', 'escribiendo', 'escribiendo'])).toEqual([
      { estado: 'escribiendo', cantidad: 2 },
      { estado: 'herramienta', cantidad: 1 },
      { estado: 'esperando', cantidad: 1 },
    ])
  })

  test('las partes de la actividad separan el ícono del texto y caben en el ancho', () => {
    expect(partesDeActividad(undefined, 30)).toEqual({ estado: 'esperando', icono: '·', texto: SIN_ACTIVIDAD })
    expect(partesDeActividad(conPensando(ACTIVIDAD_VACIA), 30)).toEqual({
      estado: 'pensando',
      icono: '…',
      texto: 'pensando',
    })
    expect(partesDeActividad(conLlamada(ACTIVIDAD_VACIA, 'Bash: git status'), 30)).toEqual({
      estado: 'herramienta',
      icono: '▸',
      texto: 'Bash: git status',
    })

    const larga = partesDeActividad(conTexto(ACTIVIDAD_VACIA, 'x'.repeat(100)), 20)
    expect(larga.icono).toBe('≡')
    expect(larga.icono.length + 1 + larga.texto.length).toBeLessThanOrEqual(20)
  })

  test('la carga muestra tokens, medidor y porcentaje, y el medidor se va si falta ancho', () => {
    expect(cargaDeAgente(null, null, 40)).toEqual({ tokens: '', barra: null, porcentaje: '', largo: 0 })
    // sin la ventana del modelo no hay porcentaje ni medidor: solo los tokens
    expect(cargaDeAgente(84_900, null, 40)).toMatchObject({ tokens: '84.9k', barra: null, porcentaje: '', largo: 5 })

    const ancha = cargaDeAgente(84_900, 8, ANCHO_PARA_EL_MEDIDOR)
    expect(ancha.barra).not.toBeNull()
    expect(`${ancha.barra?.llenos}${ancha.barra?.vacios}`).toHaveLength(ANCHO_DEL_MEDIDOR)
    expect(ancha.porcentaje).toBe('8%')
    // los tokens, un espacio, el medidor, un espacio y el porcentaje
    expect(ancha.largo).toBe(5 + 1 + ANCHO_DEL_MEDIDOR + 1 + 2)

    const angosta = cargaDeAgente(84_900, 8, ANCHO_PARA_EL_MEDIDOR - 1)
    expect(angosta.barra).toBeNull()
    expect(angosta.porcentaje).toBe('8%')
    expect(angosta.largo).toBe(5 + 1 + 2)
  })

  test('el pulso baja por las guías que se ven, salta las vacías y vuelve a empezar', () => {
    // el índice 2 es un renglón de guía vacío: el pulso no se detiene ahí
    const guias = ['   │  ', '   ├─ ', '      ', '   └─ ']
    const paso = CUADROS_POR_RENGLON_DEL_PULSO

    expect([0, paso, 2 * paso, 3 * paso, 4 * paso].map(cuadro => indiceDelPulso(cuadro, guias))).toEqual([0, 1, 3, 0, 1])
    // dentro de un mismo paso no se mueve
    expect(indiceDelPulso(paso - 1, guias)).toBe(0)
    expect(indiceDelPulso(0, [])).toBe(-1)
    expect(indiceDelPulso(5, ['   ', '      '])).toBe(-1)
    expect(indiceDelPulso(-4, guias)).toBe(0)
  })
})

describe('vista de agentes en el panel', () => {
  const ORIGEN = { kind: 'plugin' as const, name: 'contexto-lateral' }

  const SPAWN = {
    tool_use_id: 'toolu_1',
    prompt: 'mapear la API',
    description: 'revisar el diff',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' } as const,
    parentModel: 'claude-sonnet-5-5',
    background: true,
    fork: false,
  }

  /**
   * Sin `placement`, la vista de agentes a ventana completa; con `'dock'`, el panel lateral. Para ver la
   * pestaña «Agentes» en el lateral se pasa también su id.
   */
  const montar = ($: Engine, placement: 'dock' | 'full' = 'full', requestId?: string) =>
    $.ui.mount({
      plugin: 'contexto-lateral',
      surface: 'terminal',
      component: 'Pane',
      requestId: requestId ?? (placement === 'full' ? 'contexto-lateral-agentes' : 'contexto-lateral'),
      props: {
        title: 'Contexto',
        isFocused: false,
        bodyColumns: 100,
        placement,
        scroll: { offset: 0, bodyRows: 40 },
        view: {},
      },
    })

  /**
   * El motor da un id por descripción; así cada test elige quién es quién. Cada test usa ids propios:
   * la actividad de los agentes vive en la memoria del módulo y puede compartirse entre tests.
   */
  const conAgentes = (on: Parameters<typeof mock.clock>[0], ids: Record<string, string>) => {
    on('agent.spawn', (_$, e) => ({ model: 'claude-haiku-4-5', agentId: ids[e.description] ?? 'sin-id' }))
    on('agent.list', () => ({ value: [] }))
  }

  test('sin agentes la vista grande avisa que no hay nada en ejecución', async ($, on) => {
    mock.clock(on)

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: 'Agentes en vivo' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Nada en ejecución por ahora/ })).toBeDefined()
    // sin agentes no hay nada que resumir ni nada a lo que apuntar: solo una invitación a lanzar uno
    expect(await ui.find({ type: 'Text', text: /^[≡▸…·] \d/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /aparece acá/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Esc: volver al panel' })).toBeDefined()
    await ui.unmount()
  })

  test('dibuja cada agente con su descripción y cuelga al hijo de su padre', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1', 'agente hijo': 'c1' })

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })
    await $.agent.spawn({ ...SPAWN, description: 'agente hijo', parentAgentId: 'p1' })

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: / \(2\) / })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /agente padre/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /agente hijo/ })).toBeDefined()
    // el padre cierra su rama a nivel de la sesión principal y el hijo cuelga debajo
    expect(await ui.find({ type: 'Text', text: '└─ ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '   └─ ' })).toBeDefined()
    await ui.unmount()
  })

  test('los agentes de un workflow cuelgan de una línea de corrida con su id', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'primero': 'w1', 'segundo': 'w2' })

    await $.agent.spawn({ ...SPAWN, description: 'primero', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })
    await $.agent.spawn({ ...SPAWN, description: 'segundo', workflow: { runId: 'wf_abcdef123456', agentIndex: 2 } })

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: '◊ workflow wf_abcdef12' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2 agentes/ })).toBeDefined()
    // un punto por agente de la corrida, del color de lo que hace
    expect(await ui.findAll({ type: 'Text', text: '●' })).toHaveLength(2)
    await ui.unmount()
  })

  test('un clic en un nodo abre la transcripción de ese agente', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })
    const vistos: unknown[] = []
    on('ui.view', (_$, e) => {
      vistos.push(e)

      return { value: {} }
    })

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })

    const ui = await montar($)
    await ui.press({ key: 'nodo:p1' })
    expect(vistos).toEqual([{ agentId: 'p1' }])
    await ui.unmount()
  })

  test('un clic en la sesión principal vuelve a su transcripción', async ($, on) => {
    mock.clock(on)
    const vistos: unknown[] = []
    on('ui.view', (_$, e) => {
      vistos.push(e)

      return { value: {} }
    })

    const ui = await montar($)
    await ui.press({ key: 'sesion-principal' })
    expect(vistos).toEqual([{}])
    await ui.unmount()
  })

  test('si el motor no deja abrir la transcripción, la vista lo dice con la razón del motor', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })
    on('ui.view', () => ({ value: { deny: 'sin vista' } }))

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: /No se pudo abrir/ })).toBeUndefined()

    await ui.press({ key: 'nodo:p1' })
    expect(await ui.find({ type: 'Text', text: 'No se pudo abrir la transcripción: sin vista' })).toBeDefined()
    await ui.unmount()
  })

  const DETALLE = 'Últimas llamadas'

  test('un clic en un agente de workflow despliega su detalle sin pedirle su transcripción al motor; otro lo pliega', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'trabajador': 'wk1' })
    const pedidos: unknown[] = []
    on('ui.view', (_$, e) => {
      pedidos.push(e)

      return { value: {} }
    })

    await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeUndefined()

    await ui.press({ key: 'nodo:wk1' })
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Lo último que escribió' })).toBeDefined()
    // el motor contesta «no agent under that id» a un agente de workflow: ni se le pregunta
    expect(pedidos).toEqual([])

    await ui.press({ key: 'nodo:wk1' })
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeUndefined()
    await ui.unmount()
  })

  test('solo se despliega la tarjeta pulsada, con sus guías a la altura; pulsar otra le pasa el detalle', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'primera': 'dos1', 'segunda': 'dos2' })
    const deWorkflow = { runId: 'wf_abcdef123456', agentIndex: 1 }

    await $.agent.spawn({ ...SPAWN, description: 'primera', workflow: deWorkflow })
    await $.agent.spawn({ ...SPAWN, description: 'segunda', workflow: { ...deWorkflow, agentIndex: 2 } })

    const ui = await montar($)
    // una guía es un renglón de `│  `, `├─ `, `└─ ` o tres espacios (el detalle, en blanco, usa un espacio solo)
    const guias = async () => (await ui.findAll({ type: 'Text', text: /^( {3}|│  |├─ |└─ )+$/ })).length
    // la línea de la corrida ocupa 1 renglón y cada tarjeta, ALTO_DE_TARJETA
    const plegadas = 1 + 2 * ALTO_DE_TARJETA

    expect(await guias()).toBe(plegadas)

    await ui.press({ key: 'nodo:dos1' })
    expect(await ui.findAll({ type: 'Text', text: DETALLE })).toHaveLength(1)
    // la tarjeta desplegada crece con su detalle y las guías crecen con ella; la otra sigue como estaba
    expect(await guias()).toBe(plegadas + ALTO_DE_DETALLE)

    await ui.press({ key: 'nodo:dos2' })
    expect(await ui.findAll({ type: 'Text', text: DETALLE })).toHaveLength(1)
    expect(await guias()).toBe(plegadas + ALTO_DE_DETALLE)

    // otro clic en la desplegada la pliega
    await ui.press({ key: 'nodo:dos2' })
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeUndefined()
    expect(await guias()).toBe(plegadas)
    await ui.unmount()
  })

  test('un clic en un agente de workflow limpia el aviso de un intento anterior', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'comun': 'lm1', 'trabajador': 'lm2' })
    on('ui.view', () => ({ value: { deny: 'sin vista' } }))

    await $.agent.spawn({ ...SPAWN, description: 'comun' })
    await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

    const ui = await montar($)
    await ui.press({ key: 'nodo:lm1' })
    expect(await ui.find({ type: 'Text', text: /No se pudo abrir la transcripción/ })).toBeDefined()

    await ui.press({ key: 'nodo:lm2' })
    expect(await ui.find({ type: 'Text', text: /No se pudo abrir la transcripción/ })).toBeUndefined()
    await ui.unmount()
  })

  test('si ui.view falla en lugar de negar, la vista lo dice y despliega el detalle', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'comun': 'rj1' })
    on('ui.view', () => {
      throw new Error('se rompió')
    })

    await $.agent.spawn({ ...SPAWN, description: 'comun' })

    const ui = await montar($)
    await ui.press({ key: 'nodo:rj1' })
    expect(await ui.find({ type: 'Text', text: 'No se pudo abrir la transcripción.' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeDefined()
    await ui.unmount()
  })

  test('un agente común cuya transcripción el motor abre no despliega nada', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'comun': 'cm1' })
    on('ui.view', () => ({ value: {} }))

    await $.agent.spawn({ ...SPAWN, description: 'comun' })

    const ui = await montar($)
    await ui.press({ key: 'nodo:cm1' })
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeUndefined()
    await ui.unmount()
  })

  test('si el motor no abre a un agente común, la vista dice por qué y despliega su detalle', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'comun': 'cm2' })
    on('ui.view', () => ({ value: { deny: 'sin vista' } }))

    await $.agent.spawn({ ...SPAWN, description: 'comun' })

    const ui = await montar($)
    await ui.press({ key: 'nodo:cm2' })
    expect(await ui.find({ type: 'Text', text: 'No se pudo abrir la transcripción: sin vista' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: DETALLE })).toBeDefined()
    await ui.unmount()
  })

  describe('lo que hace cada agente', () => {
    const USO = {
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      model: 'claude-haiku-4-5',
    }

    /** El motor escribe estos trozos y termina el paso; devuelve lo que un consumidor del stream ve pasar. */
    const conTrozos = (on: Parameters<typeof mock.clock>[0], textos: string[]) => {
      on('turn.step', async function* (_$, e) {
        for (const text of textos) {
          yield { kind: 'text' as const, index: 0, text }
        }

        return {
          turnId: e.turnId,
          index: e.index,
          answer: textos.join(''),
          toolUses: [],
          stopReason: 'end_turn' as const,
          usage: USO,
        }
      })
    }

    const paso = async ($: Engine, agentId?: string) => {
      const vistos: unknown[] = []

      for await (const trozo of $.turn.step({
        turnId: `turno-${agentId ?? 'principal'}`,
        index: 0,
        model: 'claude-haiku-4-5',
        messageCount: 1,
        ...(agentId === undefined ? {} : { agentId }),
      })) {
        vistos.push(trozo)
      }

      return vistos
    }

    test('la tarjeta muestra lo que el agente va escribiendo y su detalle, el final de lo escrito', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'escritor': 'es1' })
      conTrozos(on, ['Había una vez ', 'un faro\n', 'junto al mar'])

      await $.agent.spawn({ ...SPAWN, description: 'escritor', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })
      await paso($, 'es1')

      const ui = await montar($)
      // el ícono de «escribiendo» va aparte del texto, para colorearlo
      expect(await ui.find({ type: 'Text', text: '≡' })).toBeDefined()

      // la frase está una vez, en la línea de actividad; al desplegar se suma la del detalle
      expect(await ui.findAll({ type: 'Text', text: 'Había una vez un faro junto al mar' })).toHaveLength(1)
      await ui.press({ key: 'nodo:es1' })
      expect(await ui.findAll({ type: 'Text', text: 'Había una vez un faro junto al mar' })).toHaveLength(2)
      await ui.unmount()
    })

    test('el encabezado resume cuántos agentes hay en cada estado', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'escritor': 'rs1', 'callado': 'rs2' })
      conTrozos(on, ['hola'])

      await $.agent.spawn({ ...SPAWN, description: 'escritor' })
      await $.agent.spawn({ ...SPAWN, description: 'callado' })
      await paso($, 'rs1')

      const ui = await montar($)
      expect(await ui.find({ type: 'Text', text: /^≡ 1\s*$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^· 1\s*$/ })).toBeDefined()
      await ui.unmount()
    })

    test('mientras el agente piensa, la tarjeta lo dice', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'pensador': 'pe1' })
      on('turn.step', async function* (_$, e) {
        yield { kind: 'thinking' as const, index: 0, text: 'hmm' }

        return {
          turnId: e.turnId,
          index: e.index,
          answer: '',
          toolUses: [],
          stopReason: 'end_turn' as const,
          usage: USO,
        }
      })

      await $.agent.spawn({ ...SPAWN, description: 'pensador' })
      await paso($, 'pe1')

      const ui = await montar($)
      expect(await ui.find({ type: 'Text', text: 'pensando' })).toBeDefined()
      await ui.unmount()
    })

    test('un agente que termina y vuelve con el mismo id arranca limpio: sin actividad y sin la tarjeta desplegada', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'volvedor': 'vo1' })
      conTrozos(on, ['hola'])
      on('classic.SubagentStop', () => ({}))
      const deWorkflow = { runId: 'wf_abcdef123456', agentIndex: 1 }

      await $.agent.spawn({ ...SPAWN, description: 'volvedor', workflow: deWorkflow })
      await paso($, 'vo1')

      const antes = await montar($)
      await antes.press({ key: 'nodo:vo1' })
      expect(await antes.find({ type: 'Text', text: 'hola' })).toBeDefined()
      expect(await antes.find({ type: 'Text', text: DETALLE })).toBeDefined()
      await antes.unmount()

      await $.classic.SubagentStop({
        stop_hook_active: false,
        agent_id: 'vo1',
        agent_transcript_path: '',
        agent_type: 'general-purpose',
      })
      await $.agent.spawn({ ...SPAWN, description: 'volvedor', workflow: deWorkflow })

      const despues = await montar($)
      expect(await despues.find({ type: 'Text', text: SIN_ACTIVIDAD })).toBeDefined()
      expect(await despues.find({ type: 'Text', text: DETALLE })).toBeUndefined()
      await despues.unmount()
    })

    test('observar un paso no cambia lo que ve quien lo consume, sea de un agente o de la sesión principal', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'escritor': 'es2' })
      conTrozos(on, ['uno', 'dos'])

      await $.agent.spawn({ ...SPAWN, description: 'escritor' })

      const deAgente = await paso($, 'es2')
      const deLaPrincipal = await paso($)

      expect(deAgente).toEqual([
        { kind: 'text', index: 0, text: 'uno' },
        { kind: 'text', index: 0, text: 'dos' },
      ])
      expect(deLaPrincipal).toEqual(deAgente)
    })

    test('las llamadas a herramientas de un agente de workflow se ven en su tarjeta', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'llamador': 'll1' })
      on('tool.call', { tool: 'Bash' }, () => ({
        result: { stdout: '', stderr: '', interrupted: false },
      }))

      await $.agent.spawn({ ...SPAWN, description: 'llamador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })
      await $.tool.call({ tool: 'Bash', command: 'git status', agentId: 'll1' })
      // la llamada de la sesión principal no se anota en ningún agente
      await $.tool.call({ tool: 'Bash', command: 'ls' })

      const ui = await montar($)
      expect(await ui.find({ type: 'Text', text: 'Bash: git status' })).toBeDefined()
      // y la de la sesión principal no se coló en la tarjeta de nadie
      expect(await ui.find({ type: 'Text', text: /Bash: ls/ })).toBeUndefined()
      await ui.unmount()
    })

    test('la llamada de un agente que no tiene tarjeta pasa tal cual por el hook', async ($, on) => {
      mock.clock(on)
      on('tool.call', { tool: 'Bash' }, () => ({
        result: { stdout: 'listo', stderr: '', interrupted: false },
      }))

      const resultado = await $.tool.call({ tool: 'Bash', command: 'echo listo', agentId: 'sin-tarjeta' })

      expect(resultado).toMatchObject({ result: { stdout: 'listo' } })
    })
  })

  describe('el atajo a /workflows', () => {
    test('el botón solo aparece cuando hay agentes de workflow', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'comun': 'cm3', 'trabajador': 'wk3' })

      await $.agent.spawn({ ...SPAWN, description: 'comun' })

      const sin = await montar($)
      expect(await sin.find({ key: 'abrir-workflows' })).toBeUndefined()
      await sin.unmount()

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const con = await montar($)
      expect(await con.find({ type: 'Button', text: 'Abrir /workflows' })).toBeDefined()
      await con.unmount()
    })

    test('el botón devuelve la vista a su pestaña y después le pide al motor el comando /workflows', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'trabajador': 'wk4' })
      const orden: string[] = []
      const pedidos: Array<{ command: string; args: string }> = []
      on('ui.close', (_$, e) => {
        orden.push(`cerrar ${e.id}`)

        return { value: undefined }
      })
      on('ui.open', (_$, e) => {
        orden.push(`abrir ${e.id} ${e.placement ?? 'en el lateral'}`)

        return { value: { isPlaced: true } }
      })
      on('command.run', (_$, e) => {
        pedidos.push(e)
        orden.push(`pedir ${e.command}`)

        return {}
      })

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const ui = await montar($)
      await ui.press({ key: 'abrir-workflows' })
      expect(pedidos).toHaveLength(1)
      expect(pedidos[0]).toMatchObject({ command: 'workflows', args: '' })
      // la vista de workflows del motor se dibuja debajo de la nuestra: a ventana completa la tapa, así
      // que antes de pedirla la vista vuelve a su pestaña del lateral
      expect(orden).toEqual([
        'cerrar contexto-lateral-agentes',
        'abrir contexto-lateral-agentes en el lateral',
        'pedir workflows',
      ])
      expect(await ui.find({ type: 'Text', text: /No se pudo abrir \/workflows/ })).toBeUndefined()
      await ui.unmount()
    })

    test('si no se puede cerrar la vista, el comando se pide igual', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'trabajador': 'wk8' })
      let pedidos = 0
      on('ui.close', () => {
        throw new Error('no se pudo cerrar')
      })
      on('command.run', () => {
        pedidos += 1

        return {}
      })

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const ui = await montar($)
      await ui.press({ key: 'abrir-workflows' })
      expect(pedidos).toBe(1)
      await ui.unmount()
    })

    test('si el motor no puede abrirlo, el motivo queda en la pestaña de agentes y no se pierde la pestaña', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'trabajador': 'wk5' })
      const abiertos: Array<{ id: string; placement?: string }> = []
      on('ui.close', () => ({ value: undefined }))
      on('ui.open', (_$, e) => {
        abiertos.push(e)

        return { value: { isPlaced: true } }
      })
      on('command.run', () => {
        throw new Error('no existe')
      })

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const ui = await montar($)
      await ui.press({ key: 'abrir-workflows' })
      expect(await ui.find({ type: 'Text', text: /No se pudo abrir \/workflows desde acá/ })).toBeDefined()
      // la vista ya volvió a su pestaña antes de pedir el comando, y ahí se queda con el motivo a la vista
      expect(abiertos.at(-1)).toMatchObject({ id: 'contexto-lateral-agentes' })
      expect(abiertos.at(-1)?.placement).toBeUndefined()
      await ui.unmount()
    })

    test('si el motor contesta con texto, la vista lo muestra pero recortado', async ($, on) => {
      mock.clock(on)
      conAgentes(on, { 'trabajador': 'wk6' })
      on('command.run', () => ({ text: 'x'.repeat(500) }))

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const ui = await montar($)
      await ui.press({ key: 'abrir-workflows' })

      const nota = await ui.find({ type: 'Text', text: /^\/workflows: x+/ })
      expect(nota).toBeDefined()
      expect(nota?.text.length).toBeLessThanOrEqual(200)
      await ui.unmount()
    })

    test('mientras el motor no contesta, el botón avisa que está pidiendo y no encola otra vez', async ($, on) => {
      const reloj = mock.clock(on)
      conAgentes(on, { 'trabajador': 'wk7' })
      let pedidos = 0
      let soltar: () => void = () => {}
      const espera = new Promise<void>(resolver => {
        soltar = resolver
      })
      on('command.run', async () => {
        pedidos += 1
        await espera

        return {}
      })

      await $.agent.spawn({ ...SPAWN, description: 'trabajador', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

      const ui = await montar($)
      const primera = ui.press({ key: 'abrir-workflows' })
      for (let i = 0; i < 50; i += 1) {
        await Promise.resolve()
      }

      expect(await ui.find({ type: 'Text', text: AVISO_DE_PEDIDO })).toBeDefined()

      // el motor suele abrir su vista sin avisar y su comando puede seguir pendiente mientras esa vista está
      // abierta: el aviso no puede quedarse pegado, aunque el pedido siga sin contestar
      await reloj.advance(PLAZO_DEL_AVISO_DE_PEDIDO_MS)
      expect(await ui.find({ type: 'Text', text: AVISO_DE_PEDIDO })).toBeUndefined()

      // otra pulsación mientras el motor no contesta no encola un segundo pedido
      await ui.press({ key: 'abrir-workflows' })
      soltar()
      await primera

      expect(pedidos).toBe(1)
      expect(await ui.find({ type: 'Text', text: /Pidiendo \/workflows/ })).toBeUndefined()
      await ui.unmount()
    })
  })

  test('el aviso se va cuando una transcripción sí se abre', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })
    let niega = true
    on('ui.view', () => ({ value: niega ? { deny: 'sin vista' } : {} }))

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })

    const ui = await montar($)
    await ui.press({ key: 'nodo:p1' })
    expect(await ui.find({ type: 'Text', text: /No se pudo abrir/ })).toBeDefined()

    niega = false
    await ui.press({ key: 'nodo:p1' })
    expect(await ui.find({ type: 'Text', text: /No se pudo abrir/ })).toBeUndefined()
    await ui.unmount()
  })

  test('el panel acoplado ofrece «Ver en grande» solo si hay agentes, y lo abre en vista grande', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })
    const pedidos: Array<{ id: string; placement?: string }> = []
    on('ui.open', (_$, e) => {
      pedidos.push(e)

      return { value: { isPlaced: true } }
    })

    const vacio = await montar($, 'dock')
    expect(await vacio.find({ key: 'ver-agentes' })).toBeUndefined()
    await vacio.unmount()

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })

    const ui = await montar($, 'dock')
    expect(await ui.find({ type: 'Button', text: 'Ver en grande' })).toBeDefined()
    await ui.press({ key: 'ver-agentes' })
    // Esc la devuelve al lateral sin cerrarla: la pestaña «Agentes» no se pierde
    expect(pedidos.at(-1)).toMatchObject({ id: 'contexto-lateral-agentes', placement: 'full' })
    expect(pedidos.at(-1)).not.toHaveProperty('closeOnEscape')
    await ui.unmount()
  })

  test('el panel lateral nunca se pide a ventana completa: un clic en él no debe reabrir la vista grande', async ($, on) => {
    const pedidos: Array<{ id: string; placement?: string }> = []
    on('env.get', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('command.register', () => ({ value: { command: 'contexto' } }))
    on('ui.open', (_$, e) => {
      pedidos.push(e)

      return { value: { isPlaced: true } }
    })
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })

    await $.session.start({ cwd: 'C:\\trabajo\\mi-proyecto', surface: 'terminal', isInteractive: true })
    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })
    await $.command.run({
      command: 'contexto',
      args: '',
      origin: ORIGEN,
      presentation: { columns: 200, isFullscreen: true },
    })
    await $.command.run({
      command: 'agentes',
      args: '',
      origin: ORIGEN,
      presentation: { columns: 200, isFullscreen: true },
    })

    const ui = await montar($, 'dock')
    await ui.press({ key: 'ver-agentes' })
    await ui.unmount()

    const delLateral = pedidos.filter(p => p.id === 'contexto-lateral')
    const delasAgentes = pedidos.filter(p => p.id === 'contexto-lateral-agentes')

    expect(delLateral.length).toBeGreaterThan(0)
    expect(delLateral.every(p => p.placement === undefined)).toBe(true)
    // la vista grande se pidió dos veces (/agentes y el botón); la pestaña, al abrir la sesión, sin ventana completa
    expect(delasAgentes.filter(p => p.placement === 'full')).toHaveLength(2)
    expect(delasAgentes.filter(p => p.placement === undefined).length).toBeGreaterThan(0)
  })

  test('al abrir la sesión, «Contexto» es la primera pestaña y pide el teclado para quedar a la vista', async ($, on) => {
    const pedidos: Array<{ id: string; focus?: true }> = []
    on('env.get', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('command.register', () => ({ value: { command: 'contexto' } }))
    on('ui.open', (_$, e) => {
      pedidos.push(e)

      return { value: { isPlaced: true } }
    })
    mock.clock(on)

    await $.session.start({ cwd: 'C:\\trabajo\\mi-proyecto', surface: 'terminal', isInteractive: true })
    for (let i = 0; i < 100; i += 1) {
      await Promise.resolve()
    }

    const ids = pedidos.map(p => p.id)
    expect(ids).toContain('contexto-lateral-agentes')
    expect(ids).toContain('contexto-lateral')
    expect(ids.indexOf('contexto-lateral')).toBeLessThan(ids.indexOf('contexto-lateral-agentes'))
    // el motor muestra la pestaña más nueva salvo que la persona tenga otra: por eso solo «Contexto» pide el teclado
    expect(pedidos.find(p => p.id === 'contexto-lateral')?.focus).toBe(true)
    expect(pedidos.find(p => p.id === 'contexto-lateral-agentes')?.focus).toBeUndefined()
  })

  // pulsa «Ver en grande» y devuelve, en orden, lo que se cerró y se abrió
  const pulsarVerEnGrande = async (
    $: Engine,
    on: Parameters<typeof mock.clock>[0],
    abiertos: string[],
    requestId?: string,
  ) => {
    mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })
    const pasos: string[] = []
    on('ui.panes', () => ({
      value: abiertos.map(id => ({ id, title: id, isShown: false, isFocused: false, isPlaced: true })),
    }))
    on('ui.close', (_$, e) => {
      pasos.push(`cerrar ${e.id}`)

      return { value: undefined }
    })
    on('ui.open', (_$, e) => {
      pasos.push(`abrir ${e.id}${e.placement === 'full' ? ' full' : ''}`)

      return { value: { isPlaced: true } }
    })

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })
    const ui = await montar($, 'dock', requestId)
    await ui.press({ key: 'ver-agentes' })
    await ui.unmount()

    return pasos
  }

  test('«Ver en grande» suelta el teclado antes de pedir la ventana y conserva el orden de las pestañas', async ($, on) => {
    const pasos = await pulsarVerEnGrande($, on, ['contexto-lateral', 'contexto-lateral-agentes'])

    expect(pasos).toEqual([
      'cerrar contexto-lateral-agentes',
      'cerrar contexto-lateral',
      'abrir contexto-lateral',
      'abrir contexto-lateral-agentes full',
    ])
  })

  test('«Ver en grande» no reabre un «Contexto» que la persona había cerrado', async ($, on) => {
    const pasos = await pulsarVerEnGrande($, on, ['contexto-lateral-agentes'], 'contexto-lateral-agentes')

    // los pasos exactos: sin cerrar antes, el botón de esta pestaña volvería a no hacer nada
    expect(pasos).toEqual([
      'cerrar contexto-lateral-agentes',
      'cerrar contexto-lateral',
      'abrir contexto-lateral-agentes full',
    ])
  })

  // pulsa «Ver en grande» en la pestaña «Agentes» y la dibuja como lo haría el motor después, en cada `colocacion`
  const pulsarYDibujar = async (
    $: Engine,
    on: Parameters<typeof mock.clock>[0],
    colocaciones: Array<'dock' | 'full'>,
  ) => {
    const reloj = mock.clock(on)
    conAgentes(on, {})
    on('ui.panes', () => ({ value: [] }))
    on('ui.close', () => ({ value: undefined }))
    on('ui.open', () => ({ value: { isPlaced: true } }))

    const boton = await montar($, 'dock', 'contexto-lateral-agentes')
    await boton.press({ key: 'ver-agentes' })
    await boton.unmount()

    for (const colocacion of colocaciones) {
      const dibujo = await montar($, colocacion, 'contexto-lateral-agentes')
      await dibujo.unmount()
    }

    await reloj.advance(PLAZO_DE_VENTANA_COMPLETA_MS)
    const despues = await montar($, 'dock', 'contexto-lateral-agentes')
    const aviso = await despues.find({ type: 'Text', text: AVISO_SIN_VENTANA_COMPLETA })
    await despues.unmount()

    return aviso
  }

  test('si el motor deja «Agentes» en el lateral, la pestaña explica por qué no se agrandó', async ($, on) => {
    expect(await pulsarYDibujar($, on, ['dock'])).toBeDefined()
  })

  test('si la vista llegó a ventana completa, no avisa nada aunque después se vuelva con Esc', async ($, on) => {
    expect(await pulsarYDibujar($, on, ['full', 'dock'])).toBeUndefined()
  })

  test('al recargar el mod con los paneles abiertos, «Contexto» no vuelve a pedir el teclado', async ($, on) => {
    const pedidos: Array<{ id: string; focus?: true }> = []
    on('env.get', () => ({ value: undefined }))
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    on('command.register', () => ({ value: { command: 'contexto' } }))
    on('ui.panes', () => ({
      value: ['contexto-lateral', 'contexto-lateral-agentes'].map(id => ({
        id,
        title: id,
        isShown: false,
        isFocused: false,
        isPlaced: true,
      })),
    }))
    on('ui.open', (_$, e) => {
      pedidos.push(e)

      return { value: { isPlaced: true } }
    })
    mock.clock(on)

    await $.session.start({ cwd: 'C:\\trabajo\\mi-proyecto', surface: 'terminal', isInteractive: true })
    for (let i = 0; i < 100; i += 1) {
      await Promise.resolve()
    }

    expect(pedidos.map(p => p.id)).toContain('contexto-lateral')
    expect(pedidos.find(p => p.focus)).toBeUndefined()
  })

  test('el logo queda una fila más abajo, para que las pestañas no lo pisen', async ($, on) => {
    mock.clock(on)

    const ui = await montar($, 'dock')
    const textos = await ui.findAll({ type: 'Text' })
    const posicionDelLogo = textos.findIndex(t => t.text.includes('▐▛███▜▌'))

    expect(posicionDelLogo).toBeGreaterThan(0)
    // todo lo que hay antes del logo es aire
    expect(textos.slice(0, posicionDelLogo).every(t => t.text.trim() === '')).toBe(true)
    await ui.unmount()
  })

  test('en el lateral la vista es compacta: ofrece «Ver en grande» y no habla de Esc', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'agente lateral': 'lt1' })

    await $.agent.spawn({ ...SPAWN, description: 'agente lateral' })

    const lateral = await montar($, 'dock', 'contexto-lateral-agentes')
    expect(await lateral.find({ type: 'Button', text: 'Ver en grande' })).toBeDefined()
    expect(await lateral.find({ type: 'Text', text: /Esc: volver al panel/ })).toBeUndefined()
    await lateral.unmount()

    const grande = await montar($)
    expect(await grande.find({ type: 'Button', text: 'Ver en grande' })).toBeUndefined()
    expect(await grande.find({ type: 'Text', text: /Esc: volver al panel/ })).toBeDefined()
    await grande.unmount()
  })

  test('/agentes abre el panel en vista grande', async ($, on) => {
    const pedidos: Array<{ id: string; placement?: string }> = []
    on('ui.open', (_$, e) => {
      pedidos.push(e)

      return { value: { isPlaced: true } }
    })

    await $.command.run({
      command: 'agentes',
      args: '',
      origin: ORIGEN,
      presentation: { columns: 200, isFullscreen: true },
    })

    expect(pedidos[0]).toMatchObject({ id: 'contexto-lateral-agentes', placement: 'full' })
    expect(pedidos[0]).not.toHaveProperty('closeOnEscape')
  })

  test('la vista grande avanza sola mientras hay agentes', async ($, on) => {
    const reloj = mock.clock(on)
    conAgentes(on, { 'agente padre': 'p1' })

    await $.agent.spawn({ ...SPAWN, description: 'agente padre' })

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: ruedaEnCuadro(0) })).toBeDefined()

    await reloj.advance(PASO_DE_ANIMACION_MS)
    expect(await ui.find({ type: 'Text', text: ruedaEnCuadro(1) })).toBeDefined()

    await reloj.advance(PASO_DE_ANIMACION_MS)
    expect(await ui.find({ type: 'Text', text: ruedaEnCuadro(2) })).toBeDefined()
    await ui.unmount()
  })
})
