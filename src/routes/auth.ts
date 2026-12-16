// routes/auth.php + AuthenticatedSessionController + RegisteredUserController
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { db } from '../db.js';
import { autenticado, visitante } from '../http/auth.js';
import { voltarComErros } from '../http/sessao.js';
import { cadastroSchema, loginSchema, validar } from '../validacao.js';

export const authRoutes = Router();

const TRINTA_DIAS = 30 * 24 * 60 * 60 * 1000;

/** O Laravel gera hashes "$2y$"; o bcryptjs entende o mesmo algoritmo como "$2b$". */
function conferirSenha(senha: string, hash: string): Promise<boolean> {
  return bcrypt.compare(senha, hash.replace(/^\$2y\$/, '$2b$'));
}

/** $request->session()->regenerate() — evita fixação de sessão. */
function regenerarSessao(req: Parameters<typeof autenticado>[0]): Promise<void> {
  return new Promise((ok, erro) => req.session.regenerate((e) => (e ? erro(e) : ok())));
}

authRoutes.get('/login', visitante, (_req, res) => res.render('auth/login'));

authRoutes.post('/login', visitante, async (req, res) => {
  const v = validar(loginSchema, req.body);
  const usuario = v.ok
    ? await db.selectFrom('users').selectAll().where('email', '=', v.dados.email).executeTakeFirst()
    : undefined;

  if (!v.ok || !usuario || !(await conferirSenha(v.dados.password, usuario.password))) {
    return voltarComErros(req, res, ['E-mail ou senha incorretos. Confira os dados e tente novamente.'], '/login');
  }

  const destino = req.session.intended ?? '/dashboard';
  await regenerarSessao(req);
  req.session.userId = usuario.id;
  // "Manter conectado": cookie persistente; senão, expira ao fechar o navegador
  if (v.dados.remember) req.session.cookie.maxAge = TRINTA_DIAS;

  res.redirect(destino);
});

authRoutes.get('/register', visitante, (_req, res) => res.render('auth/register'));

authRoutes.post('/register', visitante, async (req, res) => {
  const v = validar(cadastroSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/register');

  const { password_confirmation: _, password, ...dados } = v.dados;

  const existente = await db.selectFrom('users').select('id').where('email', '=', dados.email).executeTakeFirst();
  if (existente) return voltarComErros(req, res, ['Já existe uma conta com este e-mail.'], '/register');

  const agora = new Date();
  const resultado = await db
    .insertInto('users')
    .values({
      ...dados,
      password: await bcrypt.hash(password, 12),
      perfil: 'servidor',
      email_verified_at: null,
      remember_token: null,
      created_at: agora,
      updated_at: agora,
    })
    .executeTakeFirstOrThrow();

  await regenerarSessao(req);
  req.session.userId = Number(resultado.insertId);
  res.redirect('/dashboard');
});

authRoutes.post('/logout', autenticado, (req, res, next) => {
  req.session.destroy((e) => (e ? next(e) : res.redirect('/')));
});
