import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgenteEnCurso } from '../types'
import {
  ANCHO_MAXIMO_DE_TARJETA,
  PASO_DE_ANIMACION_MS,
  altoDeNodo,
  anchoDeTarjeta,
  aplanarArbol,
  armarArbolDeAgentes,
  avisoDeTranscripcion,
  etiquetaDeAgente,
  formatearDuracion,
  guiasDeNodo,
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

    expect(guiasDeNodo(fila(filas, 0))).toEqual(['│  ', '├─ ', '│  ', '│  '])
    expect(guiasDeNodo(fila(filas, 1))).toEqual(['│  │  ', '│  ├─ ', '│  │  ', '│  │  '])
    expect(guiasDeNodo(fila(filas, 2))).toEqual(['│  │  ', '│  └─ ', '│     ', '│     '])
    expect(guiasDeNodo(fila(filas, 3))).toEqual(['│  ', '└─ ', '   ', '   '])
  })

  test('una corrida ocupa una sola línea y sus agentes cuelgan de ella', () => {
    const filas = aplanarArbol(armarArbolDeAgentes([delWorkflow('w1', 'wf_x'), delWorkflow('w2', 'wf_x')]))

    expect(filas.map(f => f.nodo.tipo)).toEqual(['corrida', 'agente', 'agente'])
    expect(altoDeNodo(fila(filas, 0).nodo)).toBe(1)
    expect(altoDeNodo(fila(filas, 1).nodo)).toBe(4)
    expect(guiasDeNodo(fila(filas, 0))).toEqual(['└─ '])
    expect(guiasDeNodo(fila(filas, 1))).toEqual(['   │  ', '   ├─ ', '   │  ', '   │  '])
    expect(guiasDeNodo(fila(filas, 2))).toEqual(['   │  ', '   └─ ', '      ', '      '])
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

  test('el aviso de una transcripción negada manda a /workflows solo para un agente de workflow', () => {
    expect(avisoDeTranscripcion('sin vista', false)).toBe('No se pudo abrir la transcripción: sin vista')

    const deWorkflow = avisoDeTranscripcion('no agent under that id', true)
    expect(deWorkflow).toContain('/workflows')
    // la razón literal del motor se conserva: si algún día es otra, no se la disfraza
    expect(deWorkflow).toContain('no agent under that id')
  })

  test('la etiqueta distingue un workflow de un agente en segundo plano', () => {
    expect(etiquetaDeAgente(agente('a'))).toBe('')
    expect(etiquetaDeAgente(agente('a', { enSegundoPlano: true }))).toBe(' [2º plano]')
    expect(etiquetaDeAgente(agente('a', { esWorkflow: true, enSegundoPlano: true }))).toBe(' [workflow]')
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

  /** Sin `placement`, la vista de agentes (su propio panel); con `'dock'`, el panel lateral. */
  const montar = ($: Engine, placement: 'dock' | 'full' = 'full') =>
    $.ui.mount({
      plugin: 'contexto-lateral',
      surface: 'terminal',
      component: 'Pane',
      requestId: placement === 'full' ? 'contexto-lateral-agentes' : 'contexto-lateral',
      props: {
        title: 'Contexto',
        isFocused: false,
        bodyColumns: 100,
        placement,
        scroll: { offset: 0, bodyRows: 40 },
        view: {},
      },
    })

  /** El motor da un id por descripción; así cada test elige quién es quién. */
  const conAgentes = (on: Parameters<typeof mock.clock>[0], ids: Record<string, string>) => {
    on('agent.spawn', (_$, e) => ({ model: 'claude-haiku-4-5', agentId: ids[e.description] ?? 'sin-id' }))
    on('agent.list', () => ({ value: [] }))
  }

  test('sin agentes la vista grande avisa que no hay nada en ejecución', async ($, on) => {
    mock.clock(on)

    const ui = await montar($)
    expect(await ui.find({ type: 'Text', text: 'Agentes en vivo' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Nada en ejecución por ahora/ })).toBeDefined()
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
    expect(await ui.find({ type: 'Text', text: '⚙ workflow wf_abcdef12' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2 agentes/ })).toBeDefined()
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

  test('en un agente de workflow, la vista manda a /workflows y no a una transcripción que el motor no tiene', async ($, on) => {
    mock.clock(on)
    conAgentes(on, { 'primero': 'w1' })
    on('ui.view', () => ({ value: { deny: 'no agent under that id' } }))

    await $.agent.spawn({ ...SPAWN, description: 'primero', workflow: { runId: 'wf_abcdef123456', agentIndex: 1 } })

    const ui = await montar($)
    await ui.press({ key: 'nodo:w1' })
    expect(await ui.find({ type: 'Text', text: /usá \/workflows/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /no agent under that id/ })).toBeDefined()
    await ui.unmount()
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
    // Esc cierra la vista: no queda un panel sentado a ventana completa
    expect(pedidos.at(-1)).toMatchObject({ id: 'contexto-lateral-agentes', placement: 'full', closeOnEscape: true })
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
    expect(delasAgentes.length).toBe(2)
    expect(delasAgentes.every(p => p.placement === 'full')).toBe(true)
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

    expect(pedidos[0]).toMatchObject({ id: 'contexto-lateral-agentes', placement: 'full', closeOnEscape: true })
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
