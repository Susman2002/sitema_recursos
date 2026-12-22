import type { Routes } from '@angular/router';
import { Home } from './pages/home/home';

export const routes: Routes = [
  { path: '', component: Home, title: 'Inicio · RR. HH. AGEMED' },
  { path: '**', redirectTo: '' },
];
