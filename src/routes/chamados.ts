// ChamadoController — área do servidor
import { Router } from 'express';
import { db } from '../db.js';
import { lerFormularioComFotos, salvarFotos, validarFotos } from '../anexos.js';
import { anexosDo, chamadosComTecnico, gerarProtocolo, historicosDo } from '../chamados.js';
import { verificarCsrf, voltarComErros } from '../http/sessao.js';
import { novoChamadoSchema, validar } from '../validacao.js';

export const chamadoRoutes = Router();

chamadoRoutes.get('/meus-chamados', async (req, res) => {
  const chamados = await db
    .selectFrom('chamados')
    .selectAll()
    .where('user_id', '=', req.user!.id)
    .orderBy('created_at', 'desc')
    .execute();

  res.render('chamados/meus', { chamados });
});

chamadoRoutes.get('/chamados/novo', (_req, res) => res.render('chamados/create'));

// Formulário com fotos: o multer lê o corpo e só depois o token CSRF é conferido
chamadoRoutes.post('/chamados', lerFormularioComFotos, verificarCsrf, async (req, res) => {
  const errosFotos = validarFotos(req, res);
  if (res.locals.erroUpload) return voltarComErros(req, res, errosFotos, '/chamados/novo');

  const v = validar(novoChamadoSchema, req.body);
  const erros = [...(v.ok ? [] : v.erros), ...errosFotos];
  if (!v.ok || erros.length) return voltarComErros(req, res, erros, '/chamados/novo');

  const agora = new Date();
  const protocolo = gerarProtocolo();

  await db.transaction().execute(async (trx) => {
    const resultado = await trx
      .insertInto('chamados')
      .values({ ...v.dados, protocolo, user_id: req.user!.id, tecnico_id: null, resolvido_em: null, created_at: agora, updated_at: agora })
      .executeTakeFirstOrThrow();

    // Fotos/prints: gravadas fora da pasta pública
    await salvarFotos(trx, req, Number(resultado.insertId));
  });

  res.redirect(`/chamados/${protocolo}`);
});

chamadoRoutes.get('/consultar', async (req, res) => {
  const protocolo = String(req.query.protocolo ?? '').trim().toUpperCase();
  let chamado = null;
  let historicos: Awaited<ReturnType<typeof historicosDo>> = [];
  let anexos: Awaited<ReturnType<typeof anexosDo>> = [];

  if (protocolo !== '') {
    chamado =
      (await chamadosComTecnico()
        .where('c.protocolo', '=', protocolo)
        .where('c.user_id', '=', req.user!.id)
        .executeTakeFirst()) ?? null;

    if (chamado) [historicos, anexos] = await Promise.all([historicosDo(chamado.id), anexosDo(chamado.id)]);
  }

  res.render('chamados/consultar', {
    chamado,
    historicos,
    anexos,
    protocolo,
    naoEncontrado: protocolo !== '' && chamado === null,
  });
});

chamadoRoutes.get('/chamados/:protocolo', async (req, res) => {
  const chamado = await db
    .selectFrom('chamados')
    .selectAll()
    .where('protocolo', '=', req.params.protocolo)
    .where('user_id', '=', req.user!.id)
    .executeTakeFirst();

  if (!chamado) return res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Chamado não encontrado.' });

  res.render('chamados/show', { chamado, anexos: await anexosDo(chamado.id) });
});
