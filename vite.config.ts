import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: Number(process.env.PORT) || 5199, // the preview runner assigns PORT
    proxy: { '/socket.io': { target: 'http://localhost:4521', ws: true }, '/auth/club': 'http://localhost:4521' },
  },
});
