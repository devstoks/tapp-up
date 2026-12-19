/**
 * O RASCUNHO do produto: tudo o que a pessoa mexe nos 3 passos fica aqui, na memória, até clicar em salvar.
 * Trocar de passo não perde nada, e fechar sem salvar não grava nada (a janela pergunta antes).
 */
import type { StockUnit } from '../staff/types'

/** Enquadramento da foto no palco: `zoom` ≥ 1; `x` e `y` = deslocamento da imagem, em fração da largura/altura do palco. */
export type Crop = { zoom: number; x: number; y: number }
export const NO_CROP: Crop = { zoom: 1, x: 0, y: 0 }

export type DPhoto = {
  key: string
  /** Só existe se a foto já está salva no servidor. */
  id?: string
  /** O que se mostra: o endereço no servidor ou um blob: local (foto nova). */
  url: string
  /** Foto escolhida agora (ainda não enviada). */
  file?: File
  crop: Crop
  /** Foto já salva cujo enquadramento foi mexido: ao salvar, o recorte novo vira uma foto nova e a antiga sai. */
  recrop?: boolean
  /** Foto já salva fora da vertical: o recorte automático (centro) vale ao salvar, sem contar como mudança que a pessoa fez. */
  autoRecrop?: boolean
}

export type DChoice = {
  k: number
  id?: string
  name: string
  /** Texto do acréscimo ("3,00"); vazio = sem custo. */
  price: string
  active: boolean
  /** Foto da opção: endereço no servidor ou blob: local. */
  imageUrl: string | null
  /** Foto nova (já reduzida) ainda não enviada. */
  newPhoto?: Blob
  /** A foto que existia no servidor foi tirada. */
  photoRemoved?: boolean
}
export type DGroup = { k: number; id?: string; name: string; min: string; max: string; choices: DChoice[] }

export type DRecipeRow = { key: number; itemId: string; qty: number | null | undefined; initial?: number }

export type ProductFields = {
  name: string; categoryId: string; price: string; description: string
  prepMin: string; prepMax: string; servesMin: string; servesMax: string; active: boolean
}

export type ApiChoice = { id: string; name: string; priceDeltaCents: number; active: boolean; imageUrl: string | null }
export type ApiGroup = { id: string; name: string; minSelect: number; maxSelect: number; choices: ApiChoice[] }
export type ApiRecipeLine = { itemId: string; itemName: string; unit: StockUnit; itemActive: boolean; qty: number }

export const MAX_GROUPS = 8
export const MAX_CHOICES = 30
/** Os passos do assistente. O de estoque só existe quando a pessoa pode mexer na ficha técnica (estoque ligado e dono): sem isso o fluxo tem 2 passos, sem tela vazia. */
export const STEP_INFO = 'Informações do produto'
export const STEP_OPTIONS = 'Combos e opções'
export const STEP_STOCK = 'Controle de estoque'
export const stepsFor = (withStock: boolean): string[] => (withStock ? [STEP_INFO, STEP_OPTIONS, STEP_STOCK] : [STEP_INFO, STEP_OPTIONS])
