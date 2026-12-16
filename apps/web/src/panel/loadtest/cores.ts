/**
 * Uma cor fixa por empresa do teste, na ordem em que foram escolhidas (paleta categórica validada: nunca gerada, nunca
 * reaproveitada para outra coisa). A cor acompanha a empresa em todos os gráficos, na lista "Acontecendo agora" e nos cartões.
 */
export const CORES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const
export const cor = (i: number) => CORES[i % CORES.length]!
