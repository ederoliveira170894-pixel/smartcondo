# SmartCondo: planejamento da Casa de Máquinas da Piscina (34º andar)

Situação: **planejamento guardado para o futuro**. Versão: 29/12/2026.

> **Decisão do Eder (29/12/2026):** por enquanto, a Casa de Máquinas da
> Piscina terá só **um registro de anormalidade ou defeito** ("Sem
> anormalidade", "Anormalidade / defeito" ou "Não verificado"), com
> observação obrigatória e a regra de segurança no topo. Já está
> implementado. O checklist técnico abaixo **não** foi implementado e fica
> como referência, caso seja retomado.

## 1. O que muda

Hoje a Casa de Máquinas da Piscina tem 4 itens: aspiração adulta, aspiração
infantil, Aquecedor 01 e Aquecedor 02. Ela passa a ter um checklist técnico em
8 seções:

| Seção | Itens | Respostas |
|---|---|---|
| 1. Equipamentos do quadro | Bomba filtro/ozônio adulta; Bomba do trocador 01; Trocador de calor 01; Bomba filtro/ozônio infantil; Bomba do trocador 02; Trocador de calor 02 | Funcionamento normal / Desligado / Irregularidade / Não verificado |
| 2. Monitoramento elétrico | Fases 01, 02 e 03: tensão (V) e corrente (A) | Números digitados à mão |
| 3. Sobrecarga | Bomba filtro/ozônio adulta; bomba do trocador 01; bomba filtro/ozônio infantil; bomba do trocador 02 | Normal / Alerta de sobrecarga / Não verificado |
| 4. Seletores | Filtro/ozônio adulta e infantil: automático, desligado ou manual. Bombas dos trocadores 01 e 02: automático ou manual. Trocadores 01 e 02: ligado ou desligado | Posição observada |
| 5. Botão de emergência | 1 | Normal visualmente / Acionado / Danificado / Não verificado |
| 6. Hidráulica e filtragem | 11 itens: aspiração adulta e infantil, filtragem, ozônio, tubulações, registros e válvulas, vazamentos (bombas, conexões, tubulações), ruídos, vibração | Normal / Irregularidade / Não verificado |
| 7. Aquecimento | Funcionamento adulta e infantil; temperatura adulta e infantil (°C); código de erro (se houver); vazamentos e ruídos nos trocadores | Misto |
| 8. Condições gerais | 9 itens: limpeza, organização, iluminação, ventilação, água no piso, estado externo do quadro, umidade/corrosão, odor/superaquecimento, acesso livre | Normal / Irregularidade / Não verificado |

Fica mantido o que já existe: observação obrigatória por irregularidade,
plantonista e data/hora automáticos, WhatsApp manual, abertura de manutenção,
histórico, funcionamento sem internet e envio sem duplicar.

**Regra de segurança**, que aparece no topo do checklist: a vistoria é visual e
operacional. Não é preciso abrir o quadro elétrico, mexer nos seletores nem
acionar o botão de emergência.

## 2. Auditoria técnica: o que o banco atual aguenta

A tabela `vistorias` (script 05) não precisa de coluna nova: `itens` é JSON
livre. Mas há **dois limites**:

1. **Até 40 itens por vistoria.**
   - Com um item por campo, a lista dá **47 itens**: 6 + 6 medições + 4 + 6 + 1 + 11 + 4 (funcionamento e temperaturas) + 9. Não cabe.
   - **Opção A, sem migração:** agrupar as 6 medições num único item, os 6
     seletores num único item e as 2 temperaturas num único item. O código de
     erro fica dentro do item de funcionamento do aquecimento. O total cai para
     **38 itens**, mas sobram só 2 ocorrências extras por vistoria.
   - **Opção B, migração pequena (script 07, precisa de autorização):** subir
     o limite da tabela para 80 itens e 40.000 bytes. Mexe só na regra de
     tamanho; não altera RLS, permissões nem dados.
   - Recomendação: **Opção A agora**; a Opção B só se as 2 ocorrências fizerem falta.
2. **Contagem de irregularidades:** o banco conta apenas `status = 'irregular'`.
   Cada resposta nova precisa ser enquadrada em `ok`, `irregular` ou `na` (ver
   decisões abaixo).

**Fotos:** o armazenamento continua **não configurado**. A tela segue avisando
"foto indisponível". Fotos são uma etapa própria: bucket privado, políticas e
upload.

## 3. Decisões que o Eder precisa tomar antes de implementar

1. **"Desligado" (seção 1)** conta como irregularidade ou é normal? Um trocador
   pode ficar desligado de propósito quando não precisa aquecer.
2. **Seletores (seção 4):** qual é a posição normal de cada um? Por exemplo,
   automático. Outra posição vira irregularidade, ou só fica registrada?
3. **Medições e temperaturas:** só registrar os números, ou existe uma faixa
   aceitável (tensão, corrente, °C) informada pelo técnico? Sem essa faixa, o
   sistema não vai inventar limites.
4. **Código de erro:** o plano anterior dizia que o quadro **não mostra
   código** (a falha aparece por **luz amarela acesa**). O campo de código fica
   como opcional, "somente se exibido"? A luz amarela continua?
5. **Trocador x aquecedor:** os "Trocadores de calor 01 e 02" são os mesmos
   "Aquecedores 01 e 02"? O 01 é da piscina adulta e o 02 da infantil?
   *(Confirmação presencial.)*
6. **Aspiração:** os dois itens atuais de aspiração passam para a seção 6
   (mantendo o histórico).

## 4. Também pendente: 35º andar

O Eder confirmou que os "Aquecedores da piscina" do 35º andar são os mesmos
equipamentos da Casa de Máquinas da Piscina. **Proposta:** retirar o ambiente
do 35º, que fica com 4 ambientes. Vistorias antigas dele continuam no
histórico. Precisa de autorização, porque altera outro andar.

## 5. Comando de implementação (para usar depois da autorização)

> Aja como desenvolvedor do SmartCondo (Versátil Sistemas). Implemente a nova
> vistoria da Casa de Máquinas da Piscina (34º andar) conforme
> `docs/plano-casa-maquinas-piscina.md`, usando as decisões do Eder na seção 3:
> [colar as respostas aqui].
>
> Regras:
> - Altere somente `modules/vistorias-estrutura.js` (ambiente
>   `casa-maquinas-piscina`), `modules/vistorias.js`, `pages/vistorias.html` e
>   `css/vistorias.css`.
> - Não altere os outros ambientes do 34º.
> - Use a Opção A do item 2 (máximo de 38 itens, sem migração), a menos que a
>   Opção B tenha sido autorizada.
> - Generalize o checklist para aceitar, por item: lista de respostas própria
>   (cada uma enquadrada em ok/irregular/na), campos numéricos (V, A, °C) e
>   seletores de posição. Os resultados atuais (OK/Avaria/Faltando/Não
>   verificado) dos demais ambientes devem continuar iguais.
> - Separe o checklist em seções com título.
> - Grave tudo em `vistorias.itens` no mesmo formato. Mantenha `id` estável por
>   item e preserve os ids `aspiracao-adulta` e `aspiracao-infantil`.
> - Campos numéricos: aceitar só números, sem limites inventados. Alerta
>   automático só se o Eder tiver informado uma faixa.
> - Mostre no topo a regra de segurança (vistoria visual, sem abrir o quadro,
>   sem mexer nos seletores, sem acionar a emergência).
> - Preserve: fila offline, id_local, reenvio sem duplicar, WhatsApp manual,
>   abertura de manutenção (só para irregularidades), histórico, RLS,
>   autenticação e permissões.
> - Fotos: manter o aviso de indisponível (Storage não configurado).
> - Não execute SQL, commit ou push. Rode os testes no Chrome com o Supabase
>   simulado, incluindo os 4 perfis, sem internet, reenvio, limite de itens,
>   celular e computador.
> - Ao terminar, liste os arquivos alterados e os testes, e aguarde
>   autorização.
