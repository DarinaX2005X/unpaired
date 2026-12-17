import { configuration, start } from './app.mjs'

process.umask(0o077)
try {
  if (configuration().mode === 'sandbox')
    console.log('Opening sandbox. Creating signed examples on first use may take a moment.')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
try {
  const service = await start()
  console.log('Unpaired (' + service.mode + ')')
  console.log('Research Studio  ' + service.researchUrl)
  console.log('Private Treasury ' + service.treasuryUrl)
  process.once('SIGINT', service.close)
  process.once('SIGTERM', service.close)
} catch (error) {
  // Fixed store-consistency messages carry no data and tell the operator which file to restore.
  const store = /^(The (Research|Treasury) database is [\w ,.-]+|Use a separate (research|treasury|wallet) database [\w ,.-]+)$/
  console.error(error.code === 'EADDRINUSE' || error.errcode === 5
    ? 'Unpaired is already running or a port is occupied.'
    : store.test(error.message) ? error.message
    : 'Startup failed. Check data directory permissions, wallet configuration and database availability.')
  process.exitCode = 1
}
