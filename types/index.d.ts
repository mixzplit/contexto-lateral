/** Una ventana de uso del plan, con la forma de `SessionRateLimit` (el contrato no puede importar). */
export type LimiteDeUso = { kind: string; percentUsed: number; resetsAt?: string }

export type Contexto = { tokens?: number; window: number; percent?: number }

export type ModeloUsado = {
  id: string
  turnos: number
  entrada: number
  salida: number
  cache: number
}

export type Proyecto = {
  nombre: string
  rama: string | null
  worktree: string | null
}

/** Lo que `git` dice del árbol de trabajo: archivos sin comitear y archivos que cambiaron en commits desde que abrió la sesión. */
export type CambiosDeGit = {
  sinComitear: number
  comiteados: number
}

/** El commit en el que estaba la rama al abrir la sesión: desde ahí se cuenta lo comiteado. */
export type BaseDeCambios = {
  rama: string
  sha: string
}

export type AgenteEnCurso = {
  id: string
  descripcion: string
  tipo: string
  modelo: string
  enSegundoPlano: boolean
  esWorkflow: boolean
  tokens: number | null
  visto: number
  /** Id del agente que lo lanzó; `null` si lo lanzó la sesión principal. Ausente en lo que dejó una versión anterior del mod. */
  padre?: string | null
  /** Id de la corrida de workflow (`wf_…`) a la que pertenece; `null` si no es de un workflow. */
  corrida?: string | null
  /** Cuándo se lanzó (ms): de ahí sale el tiempo que lleva en curso. */
  inicio?: number
}

/** Lo último que se supo de un agente cuando terminó: sirve para reponerlo si un mensaje lo reanuda. */
export type AgenteRetirado = {
  id: string
  descripcion: string
  tipo: string
  enSegundoPlano: boolean
  detenido: number
}

/** Un shell lanzado en segundo plano (Bash o PowerShell); `visto` es la última vez que se supo que seguía vivo. */
export type ShellEnSegundoPlano = {
  id: string
  comando: string
  visto: number
}

/** Un servidor MCP instalado por la persona y si está conectado; `estado` distingue lo que no es una caída. */
export type ServidorMcp = {
  nombre: string
  conectado: boolean
  estado?: 'conectando' | 'apagado'
}

/** Una entrada de `background_tasks` del hook Stop, con la forma de `BackgroundTaskSummary` (el contrato no puede importar). */
export type TareaEnSegundoPlano = {
  id: string
  type: string
  status: string
  description: string
  command?: string
}

declare module 'claude-code' {
  interface PluginState {
    'contexto-lateral': {
      contexto: Contexto | null
      compactacion: number | null
      modelos: ModeloUsado[]
      version: string | null
      modVersion: string | null
      versionNueva: string | null
      modeloPrincipal: string | null
      proyecto: Proyecto | null
      agentes: AgenteEnCurso[]
      retirados: AgenteRetirado[]
      ventanas: Record<string, number>
      limites: LimiteDeUso[]
      shells: ShellEnSegundoPlano[]
      mcp: ServidorMcp[] | null
      mcpConsultando: boolean
      cambios: CambiosDeGit | null
      baseDeCambios: BaseDeCambios | null
      cambiosPorRevisar: boolean
      cuadro: number
      aviso: string | null
      abierto: string | null
    }
  }
}
