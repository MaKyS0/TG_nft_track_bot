import '../styles/fonts.css';
import '../styles/base.css';
import '../styles/client.css';
import '../styles/admin.css';
import { render } from 'preact';
import { registerServiceWorker } from '../sw-register';
import { AdminApp } from './App';

render(<AdminApp />, document.getElementById('app') as HTMLElement);
registerServiceWorker();
