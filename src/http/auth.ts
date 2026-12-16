// Equivalente aos middlewares 'auth', 'guest' e PerfilMiddleware.
import type { NextFunction, Request, Response } from 'express';
import { db, type Perfil } from '../db.js';

/** Carrega o usuário logado (Auth::user()) em req.user e res.locals.usuario. */
export async function carregarUsuario(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.session.userId) {
    req.user = await db.selectFrom('users').selectAll().where('id', '=', req.session.userId).executeTakeFirst();
  }
  res.locals.usuario = req.user ?? null;
  next();
}

/** Route::middleware('auth') */
export function autenticado(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    if (req.method === 'GET') req.session.intended = req.originalUrl;
    return res.redirect('/login');
  }
  next();
}

/** Route::middleware('guest') */
export function visitante(req: Request, res: Response, next: NextFunction): void {
  if (req.user) return res.redirect('/dashboard');
  next();
}

/** PerfilMiddleware::class . ':ti' */
export function perfil(esperado: Perfil) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.user?.perfil !== esperado) {
      res.status(403).render('erro', {
        titulo: 'Acesso negado',
        mensagem: 'Você não tem permissão para acessar esta página.',
      });
      return;
    }
    next();
  };
}
