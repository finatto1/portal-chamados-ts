// O que o Laravel faz "de graça" e aqui precisa ser explícito:
// flash (session('sucesso')), $errors, old(), @csrf, @method('PATCH'), redirect()->back().
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { User } from '../db.js';

interface Flash {
  sucesso?: string;
  status?: string;
  erros?: string[];
  old?: Record<string, string>;
}

declare module 'express-session' {
  interface SessionData {
    userId: number;
    csrf: string;
    intended: string;
    flash: Flash;
    artigosVistos: number[]; // conta uma visualização por sessão
    artigosAvaliados: Record<number, 'sim' | 'nao'>; // "Isso resolveu?" uma vez por sessão
  }
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

/** session()->flash(...) — vale só para a próxima requisição. */
export function flash(req: Request, dados: Flash): void {
  req.session.flash = { ...req.session.flash, ...dados };
}

/** redirect()->back()->withErrors($erros)->withInput() */
export function voltarComErros(req: Request, res: Response, erros: string[], fallback = '/'): void {
  const { password: _a, password_confirmation: _b, _csrf, _method, ...old } = req.body ?? {};
  flash(req, { erros, old });
  voltar(req, res, fallback);
}

/** redirect()->back() */
export function voltar(req: Request, res: Response, fallback = '/'): void {
  res.redirect(req.get('Referer') ?? fallback);
}

/** Move o flash da sessão para as views e disponibiliza helpers (old, erros, csrf). */
export function compartilharComViews(req: Request, res: Response, next: NextFunction): void {
  const atual = req.session.flash ?? {};
  delete req.session.flash;

  req.session.csrf ??= randomBytes(32).toString('hex');

  res.locals.sucesso = atual.sucesso;
  res.locals.status = atual.status;
  res.locals.erros = atual.erros ?? [];
  res.locals.old = (campo: string, padrao: unknown = '') => atual.old?.[campo] ?? padrao ?? '';
  res.locals.csrf = req.session.csrf;
  res.locals.query = req.query;
  res.locals.caminho = req.path;
  res.locals.usuario = null;
  next();
}

/** Rotas que recebem formulário com arquivo (multipart). */
const ROTAS_COM_ARQUIVO = ['/chamados', '/ti/chamados'];

/** Middleware VerifyCsrfToken. */
export function verificarCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  // Formulário com arquivo: o corpo só é lido pelo multer na própria rota, que chama
  // esta verificação de novo logo depois. Só as rotas listadas aceitam esse formato.
  if (req.is('multipart/form-data') && !res.locals.multipartLido) {
    if (req.method === 'POST' && ROTAS_COM_ARQUIVO.includes(req.path)) return next();
    res.status(419).render('erro', { titulo: 'Página expirada', mensagem: 'Sua sessão expirou. Volte e tente novamente.' });
    return;
  }

  const enviado = Buffer.from(String(req.body?._csrf ?? ''));
  const esperado = Buffer.from(req.session.csrf ?? '');

  if (esperado.length === 0 || enviado.length !== esperado.length || !timingSafeEqual(enviado, esperado)) {
    res.status(419).render('erro', { titulo: 'Página expirada', mensagem: 'Sua sessão expirou. Volte e tente novamente.' });
    return;
  }
  next();
}

/** @method('PATCH') — formulários HTML só enviam GET/POST. */
export function metodoPorCampo(req: Request, _res: Response, next: NextFunction): void {
  const metodo = req.method === 'POST' && typeof req.body?._method === 'string' ? req.body._method.toUpperCase() : null;
  if (metodo && ['PUT', 'PATCH', 'DELETE'].includes(metodo)) req.method = metodo;
  next();
}
