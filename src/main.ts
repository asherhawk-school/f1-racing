import './style.css';
import { readRoute } from './route';

const { screen } = readRoute(location.hash);
if (screen === 'menu') void import('./menu/screen');
else if (screen === 'weekend') void import('./weekend/screen');
else if (screen === 'learn') void import('./learn/screen');
else void import('./game');
