import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

export type ScannedRoutes = {
  ALL: {
    'home': { paramsTuple?: []; params?: {} }
    'selection.count': { paramsTuple?: []; params?: {} }
    'lessons.store': { paramsTuple?: []; params?: {} }
    'custom.store': { paramsTuple?: []; params?: {} }
    'lessons.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.answer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.give_up': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.skip': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.continue': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.back': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.next': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.summary': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.report': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'contribute.show': { paramsTuple?: []; params?: {} }
    'contribute.preview': { paramsTuple?: []; params?: {} }
    'contribute.import': { paramsTuple?: []; params?: {} }
    'preferences.update': { paramsTuple?: []; params?: {} }
    'auth.show': { paramsTuple?: []; params?: {} }
    'auth.github': { paramsTuple?: []; params?: {} }
    'auth.github.callback': { paramsTuple?: []; params?: {} }
    'auth.dev': { paramsTuple?: []; params?: {} }
    'auth.logout': { paramsTuple?: []; params?: {} }
    'account.show': { paramsTuple?: []; params?: {} }
    'account.destroy': { paramsTuple?: []; params?: {} }
    'learn.line': { paramsTuple: [ParamValue]; params: {'subject': ParamValue} }
    'learn.start': { paramsTuple: [ParamValue]; params: {'unit': ParamValue} }
    'health': { paramsTuple?: []; params?: {} }
  }
  GET: {
    'home': { paramsTuple?: []; params?: {} }
    'selection.count': { paramsTuple?: []; params?: {} }
    'lessons.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.summary': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.report': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'contribute.show': { paramsTuple?: []; params?: {} }
    'auth.show': { paramsTuple?: []; params?: {} }
    'auth.github': { paramsTuple?: []; params?: {} }
    'auth.github.callback': { paramsTuple?: []; params?: {} }
    'account.show': { paramsTuple?: []; params?: {} }
    'learn.line': { paramsTuple: [ParamValue]; params: {'subject': ParamValue} }
    'health': { paramsTuple?: []; params?: {} }
  }
  HEAD: {
    'home': { paramsTuple?: []; params?: {} }
    'selection.count': { paramsTuple?: []; params?: {} }
    'lessons.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.summary': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.report': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'contribute.show': { paramsTuple?: []; params?: {} }
    'auth.show': { paramsTuple?: []; params?: {} }
    'auth.github': { paramsTuple?: []; params?: {} }
    'auth.github.callback': { paramsTuple?: []; params?: {} }
    'account.show': { paramsTuple?: []; params?: {} }
    'learn.line': { paramsTuple: [ParamValue]; params: {'subject': ParamValue} }
    'health': { paramsTuple?: []; params?: {} }
  }
  POST: {
    'lessons.store': { paramsTuple?: []; params?: {} }
    'custom.store': { paramsTuple?: []; params?: {} }
    'lessons.answer': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.give_up': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.skip': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.continue': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.back': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'lessons.next': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'contribute.preview': { paramsTuple?: []; params?: {} }
    'contribute.import': { paramsTuple?: []; params?: {} }
    'preferences.update': { paramsTuple?: []; params?: {} }
    'auth.dev': { paramsTuple?: []; params?: {} }
    'auth.logout': { paramsTuple?: []; params?: {} }
    'account.destroy': { paramsTuple?: []; params?: {} }
    'learn.start': { paramsTuple: [ParamValue]; params: {'unit': ParamValue} }
  }
}
declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends ScannedRoutes {}
}