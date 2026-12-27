import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// No `npm run dev`, atende /api/* com as mesmas funções que rodam na Vercel.
function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      Object.assign(process.env, { ...loadEnv('development', process.cwd(), ''), ...process.env })
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.originalUrl, 'http://' + req.headers.host)
        const name = /^\/api\/([a-z-]+)$/.exec(url.pathname)?.[1]
        try {
          const handler = name && (await server.ssrLoadModule('/api/' + name + '.js'))[req.method]
          if (!handler) {
            res.statusCode = 404
            return res.end()
          }
          const chunks = []
          for await (const chunk of req) chunks.push(chunk)
          const response = await handler(new Request(url, {
            method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
          }))
          res.writeHead(response.status, Object.fromEntries(response.headers))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (error) {
          console.error(error)
          res.statusCode = 500
          res.end()
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), devApi()],
})
