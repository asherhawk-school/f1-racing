import './style.css';

if (location.hash === '#learn') void import('./learn/screen');
else void import('./game');
