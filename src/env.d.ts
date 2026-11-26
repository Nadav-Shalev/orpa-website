declare namespace App {
  interface Locals {
    /** The visitor's auth state; set by src/middleware.ts on every non-public on-demand route. */
    auth?: import('./server/auth/session').AuthState;
  }
}
