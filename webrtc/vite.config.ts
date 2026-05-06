import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// fs import preserved in commented HTTPS block below — restore alongside it.
// import fs from 'fs'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    // https: {
    //   key: fs.readFileSync('./192.168.1.105+1-key.pem'),
    //   cert: fs.readFileSync('./192.168.1.105+1.pem'),
    // }
    // https: false
  }
})

