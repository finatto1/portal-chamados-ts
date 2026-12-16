// ChamadoController — área do servidor
import { Router } from 'express';
import { db } from '../db.js';
import { chamadosComTecnico, gerarProtocolo, historicosDo } from '../chamados.js';
import { voltarComErros } from '../http/sessao.js';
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

chamadoRoutes.post('/chamados', async (req, res) => {
  const v = validar(novoChamadoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/chamados/novo');

  const agora = new Date();
  const protocolo = gerarProtocolo();

  await db
    .insertInto('chamados')
    .values({ ...v.dados, protocolo, user_id: req.user!.id, tecnico_id: null, created_at: agora, updated_at: agora })
    .execute();

  res.redirect(`/chamados/${protocolo}`);
});

chamadoRoutes.get('/consultar', async (req, res) => {
  const protocolo = String(req.query.protocolo ?? '').trim().toUpperCase();
  let chamado = null;
  let historicos: Awaited<ReturnType<typeof historicosDo>> = [];

  if (protocolo !== '') {
    chamado =
      (await chamadosComTecnico()
        .where('c.protocolo', '=', protocolo)
        .where('c.user_id', '=', req.user!.id)
        .executeTakeFirst()) ?? null;

    if (chamado) historicos = await historicosDo(chamado.id);
  }

  res.render('chamados/consultar', {
    chamado,
    historicos,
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

  res.render('chamados/show', { chamado });
});
