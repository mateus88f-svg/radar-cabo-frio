import { test } from 'node:test';
import { casos } from './casos.mjs';

for (const [nome, fn] of casos) test(nome, fn);
