import './style.css';
import { App } from './app';

const app = new App();
app.init();

// handy for poking at state from the console
(window as unknown as { app: App }).app = app;
