/** Os capítulos do tutorial guiado (um por área do painel) e o que já foi feito por cada pessoa. Leve: carregado com o painel. */
import type { ReactNode } from 'react'
import { cx } from '../../../panel/ui'
import type { Area, StaffPosition } from '../../types'

type Step = { title: string; text: string; why: string; target: string; doIt?: string }
type Chapter = { area: Area; name: string; group: 'No dia a dia' | 'Minha casa' | 'Gestão'; steps: Step[] }

export const CHAPTERS: Chapter[] = [
  { area: 'salao', name: 'Salão', group: 'No dia a dia', steps: [
    { title: 'O Salão é o mapa da casa', text: 'Cada quadrado é uma mesa. A cor diz a situação, sempre com uma bolinha e uma palavra.', why: 'você vê a casa inteira sem andar pelo salão.', target: 'mapa' },
    { title: 'As cores das mesas', text: 'Verde é livre, laranja é aberta e vermelho pediu a conta. A Mesa 5 acabou de ser ocupada: o aviso tocou no canto.', why: 'o que precisa de você aparece primeiro, com som.', target: 'aviso' },
    { title: 'Toque na Mesa 5', text: 'Abra a mesa para ver a comanda do cliente.', why: 'fazer uma vez com as próprias mãos ensina mais do que ler.', target: 'm5', doIt: 'Toque na mesa marcada' },
  ] },
  { area: 'anotar', name: 'Anotar pedido', group: 'No dia a dia', steps: [
    { title: 'Toque no item', text: 'Na comanda, “Anotar pedido” abre o cardápio. Toque no Cappuccino para pôr no pedido.', why: 'o pedido sai escrito, sem papel.', target: 'item', doIt: 'Toque no Cappuccino' },
    { title: 'Para quem é', text: 'Escolha a pessoa da mesa. Cada um vê a própria parte na conta.', why: 'na hora de pagar, cada um paga só o que pediu.', target: 'pessoa' },
    { title: 'Envie para a cozinha', text: 'Pronto: o pedido vai direto para a tela da cozinha.', why: 'ninguém precisa ir até a cozinha avisar.', target: 'enviar', doIt: 'Toque em Enviar' },
  ] },
  { area: 'cozinha', name: 'Cozinha', group: 'No dia a dia', steps: [
    { title: 'Pedido novo chegou', text: 'Os pedidos aparecem em colunas: novos, preparando e pronto. O novo toca um som.', why: 'a fila fica na ordem certa sozinha.', target: 'novo' },
    { title: 'Comece a preparar', text: 'Toque em “Começar” quando for fazer o pedido.', why: 'o garçom e o cliente veem que já está saindo.', target: 'comecar', doIt: 'Toque em Começar' },
    { title: 'Pronto vai para cá', text: 'Quando terminar, “Pronto” leva o pedido para a última coluna e avisa quem vai levar à mesa.', why: 'quem está livre é avisado na hora.', target: 'pronto' },
  ] },
  { area: 'balcao', name: 'Balcão', group: 'No dia a dia', steps: [
    { title: 'O pedido chega aqui primeiro', text: 'Quando a casa escolhe “Passa pelo balcão”, o pedido do celular para aqui para conferir.', why: 'você confere antes de a cozinha começar.', target: 'fila' },
    { title: 'Envie para a cozinha', text: 'Conferiu? Toque em “Enviar para a cozinha”.', why: 'um toque e a cozinha já recebe.', target: 'enviar', doIt: 'Toque em Enviar para a cozinha' },
    { title: 'Acompanhe daqui', text: 'As colunas ao lado mostram o que está em preparo e o que já saiu da cozinha.', why: 'você responde o cliente sem levantar.', target: 'colunas' },
  ] },
  { area: 'pagamento', name: 'Receber pagamento', group: 'No dia a dia', steps: [
    { title: 'Confira o total', text: 'A comanda mostra cada item e o total da mesa, com a taxa de serviço.', why: 'nada de somar na calculadora.', target: 'total' },
    { title: 'Receba no Pix', text: 'Escolha a forma de pagamento. Vamos usar o Pix.', why: 'Pix e cartão caem direto na conta da loja. A UPVO nunca segura o dinheiro.', target: 'pix', doIt: 'Toque em Receber no Pix' },
    { title: 'Cada um paga a sua parte', text: 'Se a mesa quiser, cada pessoa paga só o que pediu, e a conta fecha quando tudo foi pago.', why: 'acaba a conta dividida na calculadora.', target: 'partes' },
  ] },
  { area: 'cardapio', name: 'Cardápio', group: 'Minha casa', steps: [
    { title: 'Todos os produtos', text: 'Aqui ficam os produtos, por categoria, com foto e preço.', why: 'o que você muda aqui aparece no celular do cliente na hora.', target: 'lista' },
    { title: 'Acabou? Desligue', text: 'O Pão de queijo acabou. Desligue a chave: ele some do cardápio do cliente até você ligar de novo.', why: 'ninguém pede o que não tem.', target: 'chave', doIt: 'Desligue a chave' },
    { title: 'Produto novo', text: '“Novo produto” abre o cadastro em passos: dados e foto, combos e opções (e o controle de estoque, se ele estiver ligado).', why: 'em um minuto o produto está no ar.', target: 'novo' },
  ] },
  { area: 'vitrine', name: 'Vitrine', group: 'Minha casa', steps: [
    { title: 'A ordem aqui é a do app', text: 'Cada bloco tem a sua cor: banner azul, fileira verde e categoria roxa. Arraste pela alça para mudar a ordem.', why: 'você monta o cardápio como uma vitrine de loja.', target: 'lista' },
    { title: 'Clique num bloco', text: 'Clique em “Mais vendidos” para abrir o editor de lado.', why: 'cada bloco tem o seu editor, com Salvar.', target: 'bloco', doIt: 'Clique no bloco' },
    { title: 'Veja como fica', text: 'O celular ao lado mostra o app de verdade, ao vivo, marcando o bloco em que você está.', why: 'você vê antes do cliente ver.', target: 'celular' },
  ] },
  { area: 'estoque', name: 'Estoque', group: 'Minha casa', steps: [
    { title: 'O resumo do estoque', text: 'Os números do topo mostram o que está bem, o que vai acabar e o que já acabou.', why: 'você compra antes de faltar.', target: 'resumo' },
    { title: 'Insumo abaixo do mínimo', text: 'O leite está abaixo do mínimo. A linha fica vermelha e o menu mostra um número.', why: 'o aviso vem antes de o cliente pedir.', target: 'baixo' },
    { title: 'Registre a entrada', text: 'Chegou a compra? Toque em “Registrar entrada”.', why: 'o estoque baixa sozinho a cada pedido e sobe com cada entrada.', target: 'entrada', doIt: 'Toque em Registrar entrada' },
  ] },
  { area: 'relatorios', name: 'Relatórios', group: 'Gestão', steps: [
    { title: 'O mês em 4 números', text: 'Vendas, pedidos, ticket médio e gorjeta (taxa de serviço) do período.', why: 'você sabe como a casa está sem abrir planilha.', target: 'numeros' },
    { title: 'Vendas por dia', text: 'As barras mostram cada dia. O mais alto é o melhor dia.', why: 'você vê o movimento da semana num olhar.', target: 'grafico' },
    { title: 'Exporte a planilha', text: 'Para o contador: um toque e a planilha sai.', why: 'nada de copiar números à mão.', target: 'exportar', doIt: 'Toque em Exportar' },
  ] },
  { area: 'equipe', name: 'Equipe e acessos', group: 'Gestão', steps: [
    { title: 'Quem trabalha na casa', text: 'Cada pessoa entra com o próprio PIN e vê só o que o cargo dela libera.', why: 'cada um vê só o que é seu.', target: 'pessoas' },
    { title: 'O que cada cargo abre', text: 'Na tabela, cada quadrado liga ou desliga uma área para um cargo.', why: 'você decide quem mexe em quê.', target: 'tabela' },
    { title: 'Adicione alguém', text: 'Toque em “Adicionar pessoa” para cadastrar alguém novo.', why: 'em um minuto a pessoa já tem acesso.', target: 'adicionar', doIt: 'Toque em Adicionar pessoa' },
  ] },
  { area: 'ajustes', name: 'Ajustes', group: 'Gestão', steps: [
    { title: 'Tudo em seções', text: 'Os ajustes ficam em seções coloridas, com o índice ao lado.', why: 'você acha o que procura pela cor.', target: 'indice' },
    { title: 'Conta e pagamento', text: 'Taxa de serviço, pagamento da mesa e maquininhas ficam aqui.', why: 'é o que mexe no dinheiro da casa.', target: 'secao' },
    { title: 'Salve a seção', text: 'Mudou um campo de texto? A barra amarela pede para salvar. Toque em Salvar.', why: 'as chaves salvam sozinhas; os textos, só quando você manda.', target: 'salvar', doIt: 'Toque em Salvar' },
  ] },
]

const BASE: Area[] = ['salao', 'anotar', 'cozinha', 'balcao', 'pagamento', 'cardapio', 'vitrine', 'estoque', 'relatorios', 'equipe', 'ajustes']
/** Os capítulos desta pessoa: só as áreas que ela abre; Balcão e Cozinha começam pela própria tela. */
export function chaptersFor(areas: Area[], position: StaffPosition | null): Chapter[] {
  const order = [...BASE]
  const first = position === 'COUNTER' ? 'balcao' : position === 'KITCHEN' ? 'cozinha' : null
  if (first) { order.splice(order.indexOf(first), 1); order.unshift(first) }
  return order.filter((a) => areas.includes(a)).map((a) => CHAPTERS.find((c) => c.area === a)!)
}

const doneKey = (userId: string) => `tappup.tour.done:${userId}`
const knownKey = (userId: string) => `tappup.tour.known:${userId}`
export function readDone(userId: string): Area[] { try { return JSON.parse(localStorage.getItem(doneKey(userId)) ?? '[]') as Area[] } catch { return [] } }
export function markDone(userId: string, a: Area) { try { const d = new Set(readDone(userId)); d.add(a); localStorage.setItem(doneKey(userId), JSON.stringify([...d])) } catch { /* modo privado */ } }
/** Áreas que a pessoa ganhou desde a última visita (para o aviso "Você ganhou acesso..."). Guarda as de agora. */
export function newAreasSince(userId: string, areas: Area[]): Area[] {
  try {
    const raw = localStorage.getItem(knownKey(userId))
    localStorage.setItem(knownKey(userId), JSON.stringify(areas))
    if (raw === null) return []
    const known = JSON.parse(raw) as Area[]
    const done = readDone(userId)
    return areas.filter((a) => !known.includes(a) && !done.includes(a))
  } catch {
    return []
  }
}

export function ChapterList({ userId, areas, position, onOpen }: { userId: string; areas: Area[]; position: StaffPosition | null; onOpen: (a: Area) => void }): ReactNode {
  const done = readDone(userId)
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {chaptersFor(areas, position).map((c) => (
        <li key={c.area}>
          <button type="button" onClick={() => onOpen(c.area)} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-card px-3 py-2.5 text-left hover:bg-soft">
            <span className={cx('grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold', done.includes(c.area) ? 'bg-[#1F9D55] text-white' : 'bg-soft text-muted')}>{done.includes(c.area) ? '✓' : '·'}</span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{c.name}</span><span className="block text-xs text-muted">{c.steps.map((s) => s.title).join(' · ')}</span></span>
          </button>
        </li>
      ))}
    </ul>
  )
}
