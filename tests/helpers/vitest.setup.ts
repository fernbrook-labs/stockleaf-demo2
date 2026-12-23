import { afterAll } from 'vitest';
import { removeTempFolders } from './temp.ts';

afterAll(removeTempFolders);
