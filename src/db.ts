// Equivalente aos Models (User, Chamado, ChamadoHistorico) + config/database.php.
// O Kysely é um query builder tipado: as interfaces abaixo descrevem as tabelas
// criadas pelas migrations do Laravel, então o TypeScript valida cada consulta.
import { Kysely, MysqlDialect, type Generated, type Selectable, type Transaction as Trx } from 'kysely';
import { createPool } from 'mysql2';

export const PERFIS = ['servidor', 'ti'] as const;
export const TIPOS = ['computador', 'impressora', 'internet', 'sistema', 'email', 'outros'] as const;
export const URGENCIAS = ['baixa', 'media', 'alta'] as const;
export const STATUS = ['aberto', 'em_atendimento', 'resolvido'] as const;
export const TIPOS_HISTORICO = ['resposta', 'status', 'atribuicao', 'equipamento', 'abertura'] as const;
export const TIPOS_EQUIPAMENTO = ['computador', 'notebook', 'impressora', 'monitor', 'rede', 'telefone', 'outros'] as const;

export type Perfil = (typeof PERFIS)[number];
export type TipoProblema = (typeof TIPOS)[number];
export type Urgencia = (typeof URGENCIAS)[number];
export type Status = (typeof STATUS)[number];
export type TipoHistorico = (typeof TIPOS_HISTORICO)[number];
export type TipoEquipamento = (typeof TIPOS_EQUIPAMENTO)[number];

export const ROTULO_TIPO_EQUIPAMENTO: Record<TipoEquipamento, string> = {
  computador: 'Computador',
  notebook: 'Notebook',
  impressora: 'Impressora',
  monitor: 'Monitor',
  rede: 'Rede (roteador/switch)',
  telefone: 'Telefone',
  outros: 'Outros',
};

export const ROTULO_STATUS: Record<Status, string> = {
  aberto: 'Aberto',
  em_atendimento: 'Em atendimento',
  resolvido: 'Resolvido',
};

interface UsersTable {
  id: Generated<number>;
  name: string;
  email: string;
  email_verified_at: Date | null;
  password: string;
  perfil: Generated<Perfil>;
  setor: string | null;
  telefone: string | null;
  matricula: string | null;
  remember_token: string | null;
  created_at: Date | null;
  updated_at: Date | null;
}

interface ChamadosTable {
  id: Generated<number>;
  user_id: number | null;
  tecnico_id: number | null;
  protocolo: string;
  nome: string;
  setor: string;
  telefone: string;
  local: string;
  tipo: TipoProblema;
  descricao: string;
  urgencia: Generated<Urgencia>;
  status: Generated<Status>;
  resolvido_em: Date | null;
  equipamento_id: number | null;
  created_at: Date | null;
  updated_at: Date | null;
}

interface EquipamentosTable {
  id: Generated<number>;
  patrimonio: string; // número da etiqueta
  tipo: TipoEquipamento;
  descricao: string; // marca e modelo
  setor: string | null;
  local: string | null;
  ativo: Generated<number>; // tinyint(1): 1 = em uso
  observacoes: string | null;
  created_at: Date | null;
  updated_at: Date | null;
}

interface RespostasProntasTable {
  id: Generated<number>;
  titulo: string;
  texto: string;
  tipo: TipoProblema | null; // null = geral
  user_id: number | null;
  created_at: Date | null;
  updated_at: Date | null;
}

interface ArtigosTable {
  id: Generated<number>;
  titulo: string;
  tipo: TipoProblema | null; // null = geral
  palavras_chave: string | null; // ajudam a sugerir o artigo
  conteudo: string;
  publicado: Generated<number>; // tinyint(1): 0 = rascunho, só a TI vê
  visualizacoes: Generated<number>;
  util_sim: Generated<number>; // "Isso resolveu?" sim
  util_nao: Generated<number>;
  user_id: number | null;
  created_at: Date | null;
  updated_at: Date | null;
}

interface ChamadoAnexosTable {
  id: Generated<number>;
  chamado_id: number;
  user_id: number | null;
  caminho: string; // relativo à pasta de anexos, ex.: anexos/12/abc.png
  nome_original: string;
  mime: string;
  tamanho: number;
  created_at: Date | null;
  updated_at: Date | null;
}

interface ChamadoHistoricosTable {
  id: Generated<number>;
  chamado_id: number;
  user_id: number | null;
  tipo: TipoHistorico;
  mensagem: string;
  created_at: Date | null;
  updated_at: Date | null;
}

export interface Database {
  users: UsersTable;
  chamados: ChamadosTable;
  chamado_historicos: ChamadoHistoricosTable;
  chamado_anexos: ChamadoAnexosTable;
  equipamentos: EquipamentosTable;
  respostas_prontas: RespostasProntasTable;
  artigos: ArtigosTable;
}

export type User = Selectable<UsersTable>;
export type Chamado = Selectable<ChamadosTable>;
export type ChamadoHistorico = Selectable<ChamadoHistoricosTable>;
export type ChamadoAnexo = Selectable<ChamadoAnexosTable>;
export type Equipamento = Selectable<EquipamentosTable>;
export type RespostaPronta = Selectable<RespostasProntasTable>;
export type Artigo = Selectable<ArtigosTable>;
export type Transaction = Trx<Database>;

export const db = new Kysely<Database>({
  dialect: new MysqlDialect({
    pool: createPool({
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 3306),
      database: process.env.DB_DATABASE ?? 'portal_chamados',
      user: process.env.DB_USERNAME ?? 'root',
      password: process.env.DB_PASSWORD ?? '',
      // As datas são gravadas no horário de Brasília (config/app.php -> America/Sao_Paulo)
      timezone: '-03:00',
    }),
  }),
});
