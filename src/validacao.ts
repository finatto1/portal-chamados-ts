// Equivalente aos $request->validate([...]) com as mensagens em português.
import { z } from 'zod';
import { STATUS, TIPOS, TIPOS_EQUIPAMENTO, URGENCIAS } from './db.js';

const obrigatorio = (campo: string, max: number, min = 1) =>
  z
    .string({ error: `O campo ${campo} é obrigatório.` })
    .trim()
    // abort: campo vazio mostra só "obrigatório", como no Laravel (sem repetir o mínimo)
    .min(1, { error: `O campo ${campo} é obrigatório.`, abort: true })
    .min(min, `O campo ${campo} deve ter no mínimo ${min} caracteres.`)
    .max(max, `O campo ${campo} deve ter no máximo ${max} caracteres.`);

const opcao = <T extends readonly [string, ...string[]]>(valores: T, campo: string) =>
  z.enum(valores, { error: `Selecione uma opção válida em ${campo}.` });

export const novoChamadoSchema = z.object({
  nome: obrigatorio('nome', 100),
  setor: obrigatorio('secretaria/setor', 100),
  telefone: obrigatorio('telefone/ramal', 20),
  local: obrigatorio('local/sala', 100),
  tipo: opcao(TIPOS, 'tipo do problema'),
  descricao: obrigatorio('descrição', 2000, 10),
  urgencia: opcao(URGENCIAS, 'urgência'),
  patrimonio: z
    .string()
    .trim()
    .max(30, 'O campo nº de patrimônio deve ter no máximo 30 caracteres.')
    .optional()
    .transform((v) => v || null),
});

/** Campo de texto opcional: vazio vira null. */
const opcional = (campo: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `O campo ${campo} deve ter no máximo ${max} caracteres.`)
    .optional()
    .transform((v) => v || null);

export const equipamentoSchema = z.object({
  patrimonio: obrigatorio('nº de patrimônio', 30),
  tipo: opcao(TIPOS_EQUIPAMENTO, 'tipo'),
  descricao: obrigatorio('descrição (marca/modelo)', 150),
  setor: opcional('secretaria/setor', 100),
  local: opcional('local/sala', 100),
  observacoes: opcional('observações', 1000),
  // Checkbox: o hidden manda "0" e, marcado, também "1" (chega como array)
  ativo: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => ((Array.isArray(v) ? v.includes('1') : v === '1') ? 1 : 0)),
});

export const artigoSchema = z.object({
  titulo: obrigatorio('título', 150),
  tipo: z
    .union([z.literal(''), opcao(TIPOS, 'tipo de problema')])
    .optional()
    .transform((v) => v || null),
  palavras_chave: opcional('palavras-chave', 255),
  conteudo: obrigatorio('texto do artigo', 10000, 20),
  // Checkbox: o hidden manda "0" e, marcado, também "1" (chega como array)
  publicado: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => ((Array.isArray(v) ? v.includes('1') : v === '1') ? 1 : 0)),
});

export const respostaProntaSchema = z.object({
  titulo: obrigatorio('título', 100),
  texto: obrigatorio('texto', 1000, 10),
  tipo: z
    .union([z.literal(''), opcao(TIPOS, 'tipo de problema')])
    .optional()
    .transform((v) => v || null),
});

export const respostaSchema = z.object({
  mensagem: obrigatorio('resposta', 1000, 3),
  status: opcao(STATUS, 'status'),
});

export const statusSchema = z.object({
  status: opcao(STATUS, 'status'),
});

export const atribuicaoSchema = z.object({
  // '' (Sem responsável) vira null
  tecnico_id: z
    .string()
    .optional()
    .transform((v) => (v ? Number(v) : null))
    .refine((v) => v === null || Number.isInteger(v), 'Selecione um técnico válido.'),
});

export const cadastroSchema = z
  .object({
    name: obrigatorio('nome', 100),
    email: z
      .string({ error: 'O campo e-mail é obrigatório.' })
      .trim()
      .toLowerCase()
      .min(1, 'O campo e-mail é obrigatório.')
      .max(255, 'O campo e-mail deve ter no máximo 255 caracteres.')
      .pipe(z.email('Informe um e-mail válido.')),
    setor: obrigatorio('secretaria/setor', 100),
    telefone: obrigatorio('telefone/ramal', 20),
    matricula: obrigatorio('matrícula', 30),
    password: z
      .string({ error: 'O campo senha é obrigatório.' })
      .min(1, 'O campo senha é obrigatório.')
      .min(8, 'O campo senha deve ter no mínimo 8 caracteres.'),
    password_confirmation: z.string().optional(),
  })
  .refine((d) => d.password === d.password_confirmation, {
    message: 'A confirmação da senha não confere.',
    path: ['password'],
  });

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1),
  remember: z.string().optional(),
});

/** Valida e devolve os dados, ou a lista de mensagens de erro ($errors->all()). */
export function validar<S extends z.ZodType>(
  schema: S,
  dados: unknown,
): { ok: true; dados: z.output<S> } | { ok: false; erros: string[] } {
  const r = schema.safeParse(dados);
  if (r.success) return { ok: true, dados: r.data };
  return { ok: false, erros: r.error.issues.map((i) => i.message) };
}
