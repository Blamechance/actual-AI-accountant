#!/usr/bin/env node
import { loadEnv, runActual } from './lib/env.mjs';

loadEnv();
const args = process.argv.slice(2);
const result = runActual(args, { inherit: true });
process.exit(result.status ?? 1);
