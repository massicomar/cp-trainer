import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Lecciones (L3, plan §12.5 and §12.10).
 *
 * - `courses` and `units`: content, rebuilt by every sync like problems.
 *   A unit is one lesson; its cards stay as the file's JSON.
 * - `card_attempts`: one answer to a lesson's question or drill card, by the
 *   lesson item it was asked at (a question that comes back is a new item).
 * - `lessons.mode` and `unit_id`: a round ('practice') or a lesson ('unit').
 * - The Spanish statement and layer prompts of problems (D-116), which rounds
 *   and lessons show when the UI is in Spanish.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('courses', (table) => {
      table.string('subject_id').primary().references('id').inTable('subjects')
      // [{ id, name, nameEs, unitIds }], in order
      table.json('sections').notNullable()
      table.boolean('deprecated').notNullable().defaultTo(false)
    })

    this.schema.createTable('units', (table) => {
      table.string('id').primary()
      table.string('subject_id').notNullable().references('id').inTable('subjects')
      table.string('section_id').notNullable()
      // Order on the line: across sections, then within one
      table.integer('position').notNullable()
      table.json('technique_ids').notNullable()
      table.json('cards').notNullable()
      table.string('status').notNullable() // draft | ready
      table.string('author').notNullable()
      table.boolean('deprecated').notNullable().defaultTo(false)
      table.string('content_hash').notNullable()
    })

    this.schema.createTable('card_attempts', (table) => {
      table.increments('id')
      table.string('player_id').notNullable().references('id').inTable('players')
      table.integer('lesson_id').unsigned().notNullable().references('id').inTable('lessons')
      table.integer('item_index').notNullable()
      table.string('unit_id').notNullable().references('id').inTable('units')
      table.string('card_key').notNullable()
      table.string('chosen').nullable() // null for gave_up
      table.string('outcome').notNullable() // correct | wrong | gave_up
      table.integer('ms_taken').nullable()
      table.timestamp('created_at').notNullable()

      table.unique(['lesson_id', 'item_index'])
      table.index(['player_id', 'unit_id'])
    })

    this.schema.alterTable('lessons', (table) => {
      table.string('mode').notNullable().defaultTo('practice') // practice | unit
      // No foreign key: SQLite can't drop a column that has one (as players.user_id).
      table.string('unit_id').nullable()
      table.index(['player_id', 'mode', 'unit_id'])
    })

    this.schema.alterTable('problems', (table) => {
      table.text('summary_es').nullable()
    })

    this.schema.alterTable('layers', (table) => {
      table.text('prompt_es').nullable()
    })
  }

  async down() {
    this.schema.alterTable('lessons', (table) => {
      table.dropIndex(['player_id', 'mode', 'unit_id'])
    })
    // Native DROP COLUMN (see the Spanish texts migration).
    this.defer(async (db) => {
      await db.rawQuery('ALTER TABLE layers DROP COLUMN prompt_es')
      await db.rawQuery('ALTER TABLE problems DROP COLUMN summary_es')
      await db.rawQuery('ALTER TABLE lessons DROP COLUMN unit_id')
      await db.rawQuery('ALTER TABLE lessons DROP COLUMN mode')
      await db.schema.dropTable('card_attempts')
      await db.schema.dropTable('units')
      await db.schema.dropTable('courses')
    })
  }
}
