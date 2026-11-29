import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Sources and licenses (S, D-133): each problem's `license` from its file,
 * { id, author?, contest? }, for the credit line under the statement. Null
 * until the next content sync fills it; the line is left out until then.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('problems', (table) => {
      table.json('license').nullable()
    })
  }

  async down() {
    // Native DROP COLUMN, as in add_spanish_texts: knex's SQLite fallback
    // rebuilds the table, which the foreign keys from attempts block.
    this.schema.raw('ALTER TABLE problems DROP COLUMN license')
  }
}
