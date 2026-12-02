import '../styles/fonts.css';
import '../styles/base.css';
import '../styles/client.css';
import { render } from 'preact';
import { registerServiceWorker } from '../sw-register';
import { App } from './App';

render(<App />, document.getElementById('app') as HTMLElement);
registerServiceWorker();
