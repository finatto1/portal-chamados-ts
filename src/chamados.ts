// Regras de negócio que no Laravel ficavam no PainelController (registrarStatus /
// registrarAtribuicao) e nas relações dos Models (historicos, tecnico).
import { randomInt } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { db, ROTULO_STATUS, type Chamado, type Database, type Status, type TipoHistorico } from './db.js';

type Conexao = Kysely<Database> | Transaction<Database>;

const CARACTERES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** 'CH-' . now()->format('Y') . '-' . strtoupper(Str::random(6)) */
export function gerarProtocolo(): string {
  const sufixo = Array.from({ length: 6 }, () => CARACTERES[randomInt(CARACTERES.length)]).join('');
  const ano = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date());
  return `CH-${ano}-${sufixo}`;
}

/** $chamado->load('historicos.user') — ordenado por created_at, id. */
export function historicosDo(chamadoId: number) {
  return db
    .selectFrom('chamado_historicos as h')
    .leftJoin('users as u', 'u.id', 'h.user_id')
    .select(['h.id', 'h.tipo', 'h.mensagem', 'h.created_at', 'u.name as autor'])
    .where('h.chamado_id', '=', chamadoId)
    .orderBy('h.created_at')
    .orderBy('h.id')
    .execute();
}

/** $chamado->anexos */
export function anexosDo(chamadoId: number) {
  return db.selectFrom('chamado_anexos').selectAll().where('chamado_id', '=', chamadoId).orderBy('id').execute();
}

/** Chamado + nome do técnico (with('tecnico')). */
export function chamadosComTecnico() {
  return db
    .selectFrom('chamados as c')
    .leftJoin('users as t', 't.id', 'c.tecnico_id')
    .leftJoin('equipamentos as e', 'e.id', 'c.equipamento_id')
    .selectAll('c')
    .select(['t.name as tecnico_nome', 'e.patrimonio as equipamento_patrimonio', 'e.descricao as equipamento_descricao']);
}

export function tecnicos() {
  return db.selectFrom('users').select(['id', 'name']).where('perfil', '=', 'ti').orderBy('name').execute();
}

async function registrarHistorico(
  trx: Conexao,
  chamadoId: number,
  userId: number,
  tipo: TipoHistorico,
  mensagem: string,
): Promise<void> {
  const agora = new Date();
  await trx
    .insertInto('chamado_historicos')
    .values({ chamado_id: chamadoId, user_id: userId, tipo, mensagem, created_at: agora, updated_at: agora })
    .execute();
}

/** Muda o status, registra no histórico e, ao entrar em atendimento, quem mudou assume o chamado. */
export async function registrarStatus(trx: Conexao, chamado: Chamado, novoStatus: Status, userId: number): Promise<void> {
  if (chamado.status === novoStatus) return;

  // Marca quando foi resolvido; se o chamado for reaberto, volta a contar
  const resolvidoEm = novoStatus === 'resolvido' ? new Date() : null;
  await trx
    .updateTable('chamados')
    .set({ status: novoStatus, resolvido_em: resolvidoEm, updated_at: new Date() })
    .where('id', '=', chamado.id)
    .execute();
  chamado.status = novoStatus;
  chamado.resolvido_em = resolvidoEm;

  await registrarHistorico(trx, chamado.id, userId, 'status', `Status alterado para ${ROTULO_STATUS[novoStatus]}.`);

  if (novoStatus === 'em_atendimento' && !chamado.tecnico_id) {
    await registrarAtribuicao(trx, chamado, userId, userId);
  }
}

export async function registrarAtribuicao(
  trx: Conexao,
  chamado: Chamado,
  tecnicoId: number | null,
  autorId: number,
): Promise<void> {
  if ((chamado.tecnico_id ?? 0) === (tecnicoId ?? 0)) return;

  await trx.updateTable('chamados').set({ tecnico_id: tecnicoId, updated_at: new Date() }).where('id', '=', chamado.id).execute();
  chamado.tecnico_id = tecnicoId;

  let mensagem = 'Responsável removido do chamado.';
  if (tecnicoId) {
    const tecnico = await trx.selectFrom('users').select('name').where('id', '=', tecnicoId).executeTakeFirstOrThrow();
    mensagem = `Chamado atribuído ao técnico ${tecnico.name}.`;
  }

  await registrarHistorico(trx, chamado.id, autorId, 'atribuicao', mensagem);
}

/** ORDER BY status = 'resolvido', FIELD(urgencia, 'alta','media','baixa'), created_at DESC */
export const ordemDoPainel = {
  resolvidosPorUltimo: sql`c.status = 'resolvido'`,
  urgencia: sql`FIELD(c.urgencia, 'alta', 'media', 'baixa')`,
};
