// Created by anvex2012
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './style.css';

document.documentElement.dataset.os = window.vision.platform;
createRoot(document.getElementById('root')).render(<App />);
