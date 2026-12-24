// Created by anvex2012
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ root: 'ui', base: './', plugins: [react()], build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0, rolldownOptions: { input: ['ui/index.html', 'ui/alert.html'] }, modulePreload: { polyfill: false } } });
