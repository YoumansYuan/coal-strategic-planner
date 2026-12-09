import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles.css';
import { Root } from './ui/Root';

createRoot(document.getElementById('root')!).render(<Root />);
