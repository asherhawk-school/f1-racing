import './style.css';
import { readRoute } from './route';

if (readRoute(location.hash).screen === 'learn') void import('./learn/screen');
else void import('./game');
