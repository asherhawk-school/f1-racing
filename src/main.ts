import './style.css';
import { readRoute } from './route';

// The browser's back button changes the address without loading the page again.
window.addEventListener('hashchange', () => location.reload());

const { screen } = readRoute(location.hash);
if (screen === 'menu') void import('./menu/screen');
else if (screen === 'weekend') void import('./weekend/screen');
else if (screen === 'learn') void import('./learn/screen');
else void import('./game');
