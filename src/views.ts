// Helpers usados nas views (no Blade: ucfirst, Str::limit, ->format('d/m/Y H:i')).
// Ficam disponíveis nos templates como `f.dataHora(...)`, `f.ucfirst(...)` etc.

const formatoBrasilia = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** $data->format('d/m/Y H:i') no horário de Brasília. */
export function dataHora(data: Date | null): string {
  return data ? formatoBrasilia.format(data).replace(',', '') : '';
}

export function ucfirst(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** str_replace('_', ' ', ucfirst($status)) */
export function status(texto: string): string {
  return ucfirst(texto).replaceAll('_', ' ');
}

/** Str::limit($texto, $limite) */
export function limitar(texto: string, limite: number): string {
  return texto.length <= limite ? texto : texto.slice(0, limite).trimEnd() + '...';
}
