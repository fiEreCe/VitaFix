import { normalizePath } from 'vite'
import { parse } from 'vue/compiler-sfc'

const styleSignature = source => JSON.stringify(parse(source).descriptor.styles.map(style => ({
  src: style.src || null,
  scoped: Boolean(style.scoped),
  module: style.module || false,
  lang: style.lang || 'css',
})))

// Vue's style-only HMR can clear an inline style without importing its new src.
// Reload only when style imports/attributes change; ordinary CSS edits retain HMR.
export function reloadStyleSources() {
  const signatures = new Map()
  return {
    name: 'reload-vue-style-source-changes',
    enforce: 'pre',
    apply: 'serve',
    transform(source, id) {
      if (id.endsWith('.vue')) signatures.set(normalizePath(id), styleSignature(source))
      return null
    },
    async handleHotUpdate(context) {
      if (!context.file.endsWith('.vue')) return
      const file = normalizePath(context.file)
      const previous = signatures.get(file)
      const next = styleSignature(await context.read())
      signatures.set(file, next)
      if (previous === undefined || previous === next) return
      for (const module of context.modules) context.server.moduleGraph.invalidateModule(module)
      context.server.ws.send({ type: 'full-reload' })
      return []
    },
  }
}
