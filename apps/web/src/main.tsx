import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Benchmark } from './Benchmark';
import './style.css';
const Root = location.pathname === '/bench' ? Benchmark : App;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
