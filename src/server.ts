// bootstrap/app.php + routes/web.php
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import { autenticado, carregarUsuario, perfil } from './http/auth.js';
import { compartilharComViews, metodoPorCampo, verificarCsrf } from './http/sessao.js';
import { authRoutes } from './routes/auth.js';
import { chamadoRoutes } from './routes/chamados.js';
import { equipamentoRoutes } from './routes/equipamentos.js';
import { respostaRoutes } from './routes/respostas.js';
import { ajudaRoutes, artigoRoutes } from './routes/ajuda.js';
import { painelRoutes } from './routes/painel.js';
import { exibirAnexo, tamanhoLegivel } from './anexos.js';
import * as prazos from './prazos.js';
import * as formato from './views.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(raiz, 'views'));
app.locals.f = { ...formato, tamanhoLegivel };
app.locals.p = prazos;

app.use(express.static(path.join(raiz, 'public')));
app.use(express.urlencoded({ extended: false }));
app.use(
  session({
    secret: process.env.SESSION_SECRET ?? 'troque-este-segredo',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax' },
    // Em produção, troque o MemoryStore por um store persistente (ex.: express-mysql-session)
  }),
);
app.use(metodoPorCampo);
app.use(compartilharComViews);
app.use(verificarCsrf);
app.use(carregarUsuario);

app.get('/', (req, res) => res.redirect(req.user ? '/dashboard' : '/login'));
app.get('/up', (_req, res) => res.send('ok'));

app.use(authRoutes);

// Depois do login, cada perfil vai para a sua área
app.get('/dashboard', autenticado, (req, res) => res.redirect(req.user!.perfil === 'ti' ? '/ti' : '/meus-chamados'));

// Fotos anexadas (a rota confere se é o dono do chamado ou a TI)
app.get('/anexos/:anexo', autenticado, exibirAnexo);

// Área do servidor
app.use(['/meus-chamados', '/chamados', '/consultar'], autenticado, perfil('servidor'));
app.use(chamadoRoutes);

// Área da TI
// Base de conhecimento (consulta): qualquer perfil logado
app.use('/ajuda', autenticado);
app.use(ajudaRoutes);

app.use('/ti', autenticado, perfil('ti'));
app.use(painelRoutes);
app.use(equipamentoRoutes);
app.use(respostaRoutes);
app.use(artigoRoutes);

app.use((_req, res) => res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Página não encontrada.' }));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).render('erro', { titulo: 'Erro', mensagem: 'Ocorreu um erro inesperado.' });
});

const porta = Number(process.env.PORT ?? 3000);
app.listen(porta, () => console.log(`Portal de Chamados em http://localhost:${porta}`));
