#!/usr/bin/env node
import { run } from '../dist/commands/index.js'

process.exitCode = await run(process.argv.slice(2))
