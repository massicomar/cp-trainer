/*
|--------------------------------------------------------------------------
| Reload translations in development
|--------------------------------------------------------------------------
|
| @adonisjs/i18n reads resources/lang once, at boot, and `node ace serve --hmr`
| doesn't restart for JSON files, so a key added while the dev server ran
| showed "translation missing" until a manual restart (D-132).
|
*/

import { watch } from 'node:fs'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import i18nManager from '@adonisjs/i18n/services/main'

if (app.inDev) {
  const watcher = watch(app.languageFilesPath(), { recursive: true }, () => {
    i18nManager.reloadTranslations().catch((error) => logger.error(error))
  })
  watcher.unref()
}
