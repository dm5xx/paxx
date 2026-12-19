'use strict';

/**
 * HTTP router: exact method + path match. A route is a plain object
 * `{ method: 'GET' | 'POST', path: '/api/v1/state', handler: (ctx) => void }`.
 * The handler writes the response through `ctx` (`ctx.json(status, body)`).
 */
class Router {
  /** @param {{method: string, path: string, handler: Function}[]} [routes] */
  constructor(routes = []) {
    this.routes = routes;
  }

  /**
   * @param {string} method  request method, any case
   * @param {string} path    URL path without the query string
   * @returns {object|null}  the matching route, or null
   */
  match(method, path) {
    const wanted = String(method).toUpperCase();
    for (const route of this.routes) {
      if (route.method === wanted && route.path === path) return route;
    }
    return null;
  }
}

module.exports = { Router };
