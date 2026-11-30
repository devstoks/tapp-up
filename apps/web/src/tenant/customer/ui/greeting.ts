/** "Bom dia" / "Boa tarde" / "Boa noite", pela hora do celular. */
export function greeting(now = new Date()): string {
  const h = now.getHours()
  return h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

/** Só o primeiro nome (o que o cliente digitou pode ser longo). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ''
}
