// AjudaController (consulta: servidor e TI) e ArtigoController (cadastro: TI)
import { Router, type NextFunction, type Request, type Response } from 'express';
import { db, TIPOS, type Artigo } from '../db.js';
import { aproveitamento, buscar, resumo } from '../artigos.js';
import { flash, voltarComErros } from '../http/sessao.js';
import { paginar } from '../paginacao.js';
import { artigoSchema, validar } from '../validacao.js';
import { ROTULO_TIPO_PROBLEMA } from './respostas.js';

/** /ajuda: base de conhecimento para consulta. Montado depois de autenticado (qualquer perfil). */
export const ajudaRoutes = Router();

/** /ti/artigos: cadastro. Montado depois da trava de perfil TI. */
export const artigoRoutes = Router();

declare global {
  namespace Express {
    interface Locals {
      artigo: Artigo;
    }
  }
}

/** Route model binding: {artigo} só com números (Laravel: ->whereNumber('artigo')). */
async function carregarArtigo(_req: Request, res: Response, next: NextFunction, id: string) {
  const artigo = /^\d+$/.test(id)
    ? await db.selectFrom('artigos').selectAll().where('id', '=', Number(id)).executeTakeFirst()
    : undefined;

  if (!artigo) {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Artigo não encontrado.' });
    return;
  }
  res.locals.artigo = artigo;
  next();
}
ajudaRoutes.param('artigo', carregarArtigo);
artigoRoutes.param('artigo', carregarArtigo);

const tipoValido = (tipo: unknown): string | null =>
  typeof tipo === 'string' && (TIPOS as readonly string[]).includes(tipo) ? tipo : null;

// ---------- Consulta ----------

ajudaRoutes.get('/ajuda', async (req, res) => {
  const busca = String(req.query.busca ?? '').trim();
  const tipo = tipoValido(req.query.tipo);

  let artigos: Artigo[];
  if (busca !== '') {
    // Busca por relevância (título e palavras-chave pesam mais)
    artigos = await buscar(busca, tipo);
  } else {
    let q = db.selectFrom('artigos').selectAll().where('publicado', '=', 1);
    if (tipo) q = q.where('tipo', '=', tipo as Artigo['tipo'] & string);
    artigos = await q.orderBy('visualizacoes', 'desc').orderBy('titulo').execute();
  }

  res.render('ajuda/index', { artigos, busca, tipo, tipos: ROTULO_TIPO_PROBLEMA, resumo });
});

/** Sugestões enquanto o servidor descreve o problema no formulário de chamado (JSON). */
ajudaRoutes.get('/ajuda/sugestoes', async (req, res) => {
  const texto = String(req.query.texto ?? '').slice(0, 500);
  const artigos = await buscar(texto, tipoValido(req.query.tipo), 3);

  res.json(artigos.map((a) => ({ titulo: a.titulo, resumo: resumo(a, 110), url: `/ajuda/${a.id}` })));
});

ajudaRoutes.get('/ajuda/:artigo', async (req, res) => {
  const artigo = res.locals.artigo;

  // Rascunho: só a TI vê
  if (!artigo.publicado && req.user!.perfil !== 'ti') {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Artigo não encontrado.' });
    return;
  }

  // Conta uma visualização por sessão
  const vistos = req.session.artigosVistos ?? [];
  if (artigo.publicado && !vistos.includes(artigo.id)) {
    await db.updateTable('artigos').set((eb) => ({ visualizacoes: eb('visualizacoes', '+', 1) })).where('id', '=', artigo.id).execute();
    req.session.artigosVistos = [...vistos, artigo.id];
    artigo.visualizacoes += 1;
  }

  let relacionados = db
    .selectFrom('artigos')
    .selectAll()
    .where('publicado', '=', 1)
    .where('id', '!=', artigo.id);
  relacionados = artigo.tipo === null ? relacionados.where('tipo', 'is', null) : relacionados.where('tipo', '=', artigo.tipo);

  res.render('ajuda/show', {
    artigo,
    tipos: ROTULO_TIPO_PROBLEMA,
    avaliado: req.session.artigosAvaliados?.[artigo.id] ?? null,
    relacionados: await relacionados.orderBy('visualizacoes', 'desc').limit(3).execute(),
    resumo,
  });
});

/** "Isso resolveu seu problema?": uma resposta por sessão. */
ajudaRoutes.post('/ajuda/:artigo/avaliar', async (req, res) => {
  const artigo = res.locals.artigo;
  const util = req.body?.util;

  if (!artigo.publicado || (util !== 'sim' && util !== 'nao')) {
    res.status(422).render('erro', { titulo: 'Resposta inválida', mensagem: 'Escolha "Sim" ou "Não".' });
    return;
  }

  const avaliados = req.session.artigosAvaliados ?? {};
  if (!avaliados[artigo.id]) {
    const coluna = util === 'sim' ? 'util_sim' : 'util_nao';
    await db.updateTable('artigos').set((eb) => ({ [coluna]: eb(coluna, '+', 1) })).where('id', '=', artigo.id).execute();
    req.session.artigosAvaliados = { ...avaliados, [artigo.id]: util };
  }

  res.redirect(`/ajuda/${artigo.id}`);
});

// ---------- Cadastro (TI) ----------

artigoRoutes.get('/ti/artigos', async (req, res) => {
  const { busca, tipo, ordem } = req.query as Record<string, string | undefined>;
  let q = db.selectFrom('artigos').selectAll();

  if (busca?.trim()) {
    const termo = `%${busca.trim()}%`;
    q = q.where((eb) => eb.or([eb('titulo', 'like', termo), eb('palavras_chave', 'like', termo), eb('conteudo', 'like', termo)]));
  }

  if (tipo === 'geral') q = q.where('tipo', 'is', null);
  else if (tipoValido(tipo)) q = q.where('tipo', '=', tipo as Artigo['tipo'] & string);

  // Padrão: os mais acessados primeiro
  if (ordem === 'titulo') q = q.orderBy('titulo');
  else if (ordem === 'recentes') q = q.orderBy('updated_at', 'desc');
  else if (ordem === 'nao_ajudou') q = q.orderBy('util_nao', 'desc').orderBy('titulo');
  else q = q.orderBy('visualizacoes', 'desc').orderBy('titulo');

  const todos = await q.execute();
  const paginador = paginar(req, todos.length);

  res.render('artigos/index', {
    artigos: todos.slice(paginador.offset, paginador.offset + paginador.porPagina),
    paginador,
    tipos: ROTULO_TIPO_PROBLEMA,
    resumo,
    aproveitamento,
  });
});

artigoRoutes.get('/ti/artigos/novo', (_req, res) => {
  res.render('artigos/form', { artigo: null, tipos: ROTULO_TIPO_PROBLEMA });
});

artigoRoutes.post('/ti/artigos', async (req, res) => {
  const v = validar(artigoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/ti/artigos/novo');

  const agora = new Date();
  const r = await db
    .insertInto('artigos')
    .values({ ...v.dados, user_id: req.user!.id, created_at: agora, updated_at: agora })
    .executeTakeFirstOrThrow();

  flash(req, { sucesso: 'Artigo cadastrado.' });
  res.redirect(`/ajuda/${Number(r.insertId)}`);
});

artigoRoutes.get('/ti/artigos/:artigo/editar', (_req, res) => {
  res.render('artigos/form', { artigo: res.locals.artigo, tipos: ROTULO_TIPO_PROBLEMA });
});

artigoRoutes.put('/ti/artigos/:artigo', async (req, res) => {
  const artigo = res.locals.artigo;
  const v = validar(artigoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, `/ti/artigos/${artigo.id}/editar`);

  await db.updateTable('artigos').set({ ...v.dados, updated_at: new Date() }).where('id', '=', artigo.id).execute();

  flash(req, { sucesso: 'Artigo atualizado.' });
  res.redirect(`/ajuda/${artigo.id}`);
});

artigoRoutes.delete('/ti/artigos/:artigo', async (req, res) => {
  const artigo = res.locals.artigo;
  await db.deleteFrom('artigos').where('id', '=', artigo.id).execute();

  flash(req, { sucesso: `Artigo "${artigo.titulo}" excluído.` });
  res.redirect('/ti/artigos');
});
