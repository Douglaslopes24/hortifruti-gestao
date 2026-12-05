# Hortifruti Gestão: servidor local

Sistema de vendas, caixa, estoque, clientes e fiado que roda **no PC da loja** (Windows) e é usado pelos celulares e tablets da equipe através do **Tailscale**. Também:

- recebe **pedidos pelo WhatsApp** com atendimento automático;
- **imprime na térmica** os pedidos e os recibos;
- **toca um aviso** no PC e nos aparelhos quando chega pedido;
- mantém uma **pasta por cliente** com relatório atualizado a cada venda e pagamento.

Nada fica na nuvem. Os dados ficam no PC, na pasta do sistema.

---

## 1. Instalação no PC da loja

Requisitos: Windows 10 ou 11 (64 bits) e conta no Tailscale (gratuita).

1. **Tailscale no PC**: instale em <https://tailscale.com/download/windows> e entre com a conta da loja.
2. Copie o **`HortifrutiGestao-Instalador.exe`** para o PC e abra com dois cliques.
   - O Windows pode mostrar *"O Windows protegeu o computador"*, porque o instalador não tem assinatura digital paga. Clique em **Mais informações › Executar assim mesmo**.
3. Escolha **PC da loja (servidor + app)** e deixe a pasta `C:\HortifrutiGestao`.
   O instalador já traz o Node.js e tudo o que precisa (não baixa nada). Ele também:
   - cria o `config.json`;
   - libera a porta **só para o Tailscale e a rede da loja** no Firewall do Windows;
   - faz o servidor ligar sozinho quando o Windows liga, sem janela;
   - cria o atalho **Hortifruti Gestão** na Área de Trabalho e no Menu Iniciar.
4. Abra o atalho e crie o administrador. O primeiro acesso só funciona no próprio PC, nunca pela rede.

O atalho abre o sistema numa **janela própria** (o Edge em modo app), sem barra de endereço, e o alarme de pedido toca sem precisar clicar na tela antes.

No Menu Iniciar, a pasta *Hortifruti Gestão* também tem **Pasta dos clientes**, **Servidor (janela de diagnóstico)** e **Desinstalar**. Os registros ficam em `C:\HortifrutiGestao\logs\servidor.log`.

Desative a suspensão do PC (*Configurações › Sistema › Energia*). Se o PC dormir, o sistema sai do ar.

**Instalação manual**, sem o instalador: baixe o ZIP do repositório, extraia em `C:\HortifrutiGestao`, abra o PowerShell como administrador e rode `powershell -ExecutionPolicy Bypass -File scripts\instalar.ps1` (instala o Node.js pelo winget).

### Outros computadores (caixa 2, escritório)

Rode o mesmo instalador e escolha **Outro computador (só o app)**. Ele pede o endereço do PC da loja (`100.x.x.x:8080`) e cria o atalho. O Tailscale precisa estar ligado nesse computador, e o administrador aprova o computador na primeira vez (veja abaixo). Para trocar o endereço, rode o instalador de novo.

## 2. Celulares e tablets: app Android

1. Instale o app **Tailscale** no aparelho e entre com a **mesma conta** da loja.
2. Baixe o **`HortifrutiGestao.apk`** no celular e abra. O Android pede para **permitir a instalação de apps desta fonte** (do navegador ou do gerenciador de arquivos). Permita e instale.
3. No app, digite o endereço do PC da loja. No PC, veja o IP no ícone do Tailscale (ou rode `tailscale ip -4`), algo como `100.101.102.103`. O endereço fica `100.101.102.103:8080`.
4. No PC, em **Aparelhos e segurança**, clique em **Abrir cadastro por 10 minutos**.
5. O app mostra **"Aguardando aprovação"** e um **código de 4 números**. No PC, confira o código, dê um nome ("Celular do João") e clique em **Aprovar**.
6. O app recarrega sozinho e mostra a tela de login.

O app:
- **avisa de pedido novo mesmo fechado**: notificação com alarme e vibração, que toca até alguém abrir. Na primeira vez, permita as notificações e deixe o app **sem restrição de bateria** (ele pede);
- mantém a **tela ligada** na aba Pedidos;
- salva PDF, planilha e backup na pasta que você escolher;
- anexa fotos de comprovantes (da galeria ou dos arquivos).

Para trocar o servidor: na tela de login, toque em **Trocar servidor**.

Sem o app (iPhone, por exemplo), abra o endereço `http://100.101.102.103:8080` no navegador. Funciona igual, só sem o aviso com o app fechado. Com o MagicDNS do Tailscale ligado, dá para usar o nome do PC em vez do IP: `http://nome-do-pc:8080`.

## 3. Segurança: como o acesso é controlado

Cada acesso passa por estas barreiras, nesta ordem:

| Barreira | O que faz |
|---|---|
| Firewall do Windows | A porta só aceita conexões da rede Tailscale (100.64.0.0/10) e da rede local da loja. |
| Origem do IP | Qualquer IP de fora do Tailscale e da rede da loja é **bloqueado na hora**. |
| Identidade do aparelho | Pelo Tailscale, o servidor pergunta ao próprio Tailscale (`tailscale whois`) qual aparelho é. Essa identidade é criptográfica e não dá para falsificar. Pela rede da loja, o servidor usa o **endereço MAC** do aparelho. |
| Aprovação | Só aparelhos **aprovados pelo administrador** chegam à tela de login. Aparelho desconhecido é recusado e, se insistir, o IP é bloqueado. |
| Login | Senha guardada com *scrypt*. Com **5 senhas erradas em 15 minutos**, o IP fica bloqueado por 30 minutos, e o tempo dobra a cada reincidência. O usuário também é travado depois de muitas falhas. |
| Sessão | Presa ao aparelho: um cookie copiado para outro aparelho não funciona. Expira após 12 h sem uso. |
| Permissões | O servidor confere cada gravação pelo perfil, não só a tela. Vendedor não muda preço, não cancela venda, não vê configurações. |
| Proteção extra | Bloqueio de requisições forjadas (cabeçalho próprio, mesma origem e cookie *SameSite=Strict*), cabeçalhos de segurança com CSP e limite de requisições por IP. |

Em **Aparelhos e segurança** o administrador vê:

- os aparelhos e o cadastro de novos;
- os IPs bloqueados, com o botão de desbloquear;
- quem está conectado;
- o registro de eventos: logins, falhas, bloqueios e aparelhos recusados.

As regras de bloqueio ficam no `config.json` do PC, que só quem tem acesso ao PC pode mudar:

- `tentativasLogin`, `janelaMin`, `bloqueioMin` e `sessaoHoras`;
- `permitirRedeLocal`: ponha `false` para aceitar **só** o Tailscale.

Depois de mudar o arquivo, reinicie o servidor.

**Sobre o endereço MAC.** O MAC só existe dentro da mesma rede. Pelo Tailscale ele não chega ao servidor, por isso lá o sistema usa a identidade do Tailscale, que é mais forte. Na rede da loja, o MAC tem dois cuidados:

- Ele pode ser imitado por quem já está na rede.
- Celulares usam "MAC aleatório" por rede. Desligue isso no Wi-Fi da loja: *Android: Wi-Fi › rede › Privacidade › MAC do aparelho*; *iPhone: Wi-Fi › (i) › Endereço Wi-Fi privado*. Se não desligar, o aparelho aparece como novo de vez em quando.

Para segurança máxima, use `permitirRedeLocal: false` e acesse só pelo Tailscale, mesmo dentro da loja.

**Não use `tailscale serve` nem `tailscale funnel`** para este sistema. Eles repassam o acesso como se viesse do próprio PC. O servidor detecta isso e recusa.

O tráfego pelo Tailscale já vai criptografado (WireGuard), mesmo com o endereço começando com `http://`.

No painel do Tailscale (*Access controls*) você pode limitar ainda mais quem chega à porta 8080 do PC.

## 4. Impressora térmica

Funciona com impressoras **de rede** ESC/POS (Epson, Elgin, Bematech, Daruma, Tanca, Xprinter e compatíveis) na porta 9100.

1. Ligue a impressora no roteador da loja por cabo de rede e dê a ela um **IP fixo**. O IP aparece no autoteste: segure o botão de avanço ao ligar.
2. Em **Configurações › Impressora térmica**:
   - marque *Usar impressora*;
   - informe o IP e o papel: 80 mm = 48 colunas, 58 mm = 32 colunas;
   - salve e clique em **Imprimir teste**.
3. Se os acentos saírem errados, troque a opção **Acentos** para CP860 ou CP858.

O que é impresso:

- **Pedido do WhatsApp**: na hora em que chega (pode ligar o bip da impressora, se ela tiver).
- **Recibo de venda**: ao finalizar, se marcado.
- **Recibo de pagamento**: ao receber ou pagar uma conta, se marcado.
- **Qualquer recibo, a qualquer hora**: botão **Imprimir na térmica** na tela do recibo.

## 5. WhatsApp: pedidos automáticos

1. Em **Configurações › WhatsApp da loja** aparece um **QR Code**.
2. No celular da loja: *WhatsApp › Aparelhos conectados › Conectar um aparelho*, e aponte para o código.
3. Ajuste o atendimento:
   - loja aberta ou fechada e a mensagem de fechado;
   - entrega, taxa e pedido mínimo;
   - fiado para clientes com limite de crédito;
   - aviso de situação do pedido.

Como o cliente pede:

- Manda **"oi"** e recebe a lista de produtos ativos com estoque e preço.
- Pede por número e quantidade (`3 2`), por nome (`tomate 1,5 kg`, `2 maços de alface`), um por linha ou separado por vírgula.
- Comandos: **ver** mostra o carrinho; **remover 2** tira um item; **fechar** conclui; **cancelar**; **atendente** chama uma pessoa e o robô fica 2 h sem responder.
- O robô pergunta entrega ou retirada, o endereço, a forma de pagamento (PIX, dinheiro com troco, cartão na entrega e, se permitido, fiado) e pede confirmação.

Quando o pedido é confirmado:

- O pedido é **gravado** e aparece em **Pedidos (WhatsApp)** com um número.
- Sai **impresso** na térmica.
- O PC **bipa**, e os celulares e tablets com o sistema aberto **tocam** com um alerta vermelho. O toque repete por até 1 minuto, até alguém tocar na tela.
- Se o cliente não existir, é **cadastrado** pelo telefone e nome do WhatsApp.

Para atender o pedido:

- Use **Separando**, **Pronto p/ retirada** ou **Saiu p/ entrega**. O cliente recebe um aviso no WhatsApp a cada mudança.
- **Abrir no caixa** leva o pedido para a tela Vender. Confira os pesos e finalize: a venda baixa o estoque, entra no caixa (ou no fiado), e o pedido vira *Concluído*.
- **Cancelar** pede o motivo, e o cliente é avisado.

O som do navegador só toca depois que alguém toca na tela uma vez: é uma regra dos navegadores. Deixe o tablet do balcão com a tela **Pedidos** aberta e a tela sempre ligada.

**Atenção, leia antes de usar.** A conexão com o WhatsApp usa o mesmo método do WhatsApp Web, pela biblioteca *Baileys*. **Não é a API oficial da Meta**, e o WhatsApp pode bloquear números que usam automação. Para reduzir o risco:

- Use um **número próprio da loja** (de preferência WhatsApp Business), não o pessoal.
- O robô só **responde** a quem escreve. Não use o sistema para mandar mensagens em massa.
- Abra o WhatsApp no celular de vez em quando: aparelhos conectados caem depois de uns 14 dias com o celular desligado.

A sessão fica na pasta `whatsapp-sessao`. Ela dá acesso ao WhatsApp da loja: não copie nem compartilhe essa pasta.

## 6. Pastas dos clientes

Na pasta `clientes\`, cada cliente tem uma pasta `Nome - telefone` com:

- `relatorio.pdf`:
  - total comprado, à vista e a prazo;
  - fiado **pendente** e **atrasado**;
  - **dias de atraso** de cada conta;
  - atraso médio nos pagamentos;
  - pagamentos recebidos e histórico de compras.
- `movimentacoes.csv`: as mesmas informações, para abrir no Excel.

Os arquivos são refeitos sozinhos a cada venda, pagamento, fiado ou mudança no cadastro. Se o PDF estiver aberto no Windows na hora, o novo é salvo ao lado como `relatorio (atualizado).pdf`. Em **Configurações** há um botão para refazer todos.

## 7. Backups

- Cada alteração é gravada no disco na hora, no diário `dados\diario.jsonl`. Se faltar luz, nada se perde.
- Todo dia o servidor guarda uma cópia em `backups\` e mantém as últimas 30.
- Em **Configurações › Backup** você pode:
  - baixar uma cópia;
  - fazer uma cópia agora;
  - restaurar uma cópia do servidor ou um arquivo.

  Antes de restaurar, o servidor guarda o estado atual. Usuários e aparelhos não são trocados na restauração.
- **Guarde cópias fora do PC**: pendrive, Google Drive ou OneDrive. Leve as pastas `dados`, `backups` e `clientes`.

## 8. Nota fiscal (MEI)

A nota é emitida no **app do governo**. Esse app não aceita integração com outros sistemas, então o Hortifruti Gestão não emite a nota sozinho: ele deixa os dados prontos e guarda tudo depois.

1. **Cadastre uma vez**:
   - o **CPF ou CNPJ** dos clientes que pedem nota (*Clientes › Editar*). O sistema confere se o número é válido, inclusive o CNPJ novo com letras;
   - o **NCM** de cada produto (*Produtos e estoque › Editar*). O campo sugere códigos comuns de hortifrúti; confirme com seu contador.
2. Na venda, toque em **Nota fiscal** (no recibo ou na lista de *Vendas*). Aparecem o destinatário e os produtos com NCM, CFOP, quantidade, unidade e valores. **Toque num valor para copiar** e cole no app do governo.
3. Depois de emitir, toque em **Registrar nota emitida** e anexe o **XML** e/ou o **PDF (DANFE)**. Com o XML, o número, a série, a data e a chave são preenchidos sozinhos. Também dá para colar só a chave de acesso.

O que o sistema faz com isso:
- guarda os arquivos e copia para a pasta do cliente, em `clientes\<cliente>\Notas fiscais`;
- mostra a nota no recibo, no histórico do cliente e no relatório da pasta do cliente;
- em *Vendas*, filtra **com nota**, **sem nota** e **empresas (CNPJ) sem nota**. O MEI é obrigado a dar nota quando vende para empresa, e o sistema avisa quando isso fica pendente;
- em *Relatórios › MEI – receitas brutas por mês*, soma as vendas com e sem nota, mostra quanto do **limite anual do MEI** já foi usado e gera o **Relatório Mensal das Receitas Brutas** em PDF, no modelo oficial, para assinar e guardar. Vendas a prazo contam no mês da venda.

O limite anual (padrão R$ 81.000,00) e o CFOP (padrão 5102) ficam em *Configurações › Nota fiscal (MEI)*. Para cancelar uma nota, use o app do governo. O prazo para cancelar é curto, e cancelar a venda aqui não cancela a nota.

## 9. Atualizar o sistema

Rode o **instalador novo** por cima. Ele desliga o servidor, troca os arquivos do programa e liga de novo. As pastas `dados`, `clientes`, `backups`, `whatsapp-sessao` e o `config.json` não são tocadas. Desinstalar também não apaga essas pastas.

No celular, instale o APK novo por cima do antigo.

Na instalação manual: baixe a versão nova por cima da pasta, rode `npm ci --omit=dev` e reinicie o PC ou a tarefa *Hortifruti Gestão*.

## Estrutura

```
servidor.js            servidor web, rotas e ganchos (impressão, pastas, pedidos)
src/armazem.js         banco de dados em arquivo (foto + diário com fsync)
src/seguranca.js       porteiro, aparelhos, bloqueios, login e sessões
src/regras.js          estoque, contas, resumo do cliente e permissões
src/impressora.js      cupons ESC/POS e fila de impressão
src/pastasClientes.js  relatório PDF/CSV de cada cliente
src/bot.js             atendimento automático (conversa → pedido)
src/whatsapp.js        conexão com o WhatsApp (QR Code)
public/index.html      a tela do sistema
scripts/               instalação, execução oculta e remoção no Windows
instalador/            instalador do Windows (NSIS) e o app para PC
android/               app Android (WebView + avisos em segundo plano)
test/                  testes automáticos (npm test)
```

Para rodar os testes: `npm install` e depois `npm test`.

### Gerar o instalador e o APK

Os dois são gerados no Linux (ou macOS) e saem na pasta `dist/`:

- **Instalador do Windows**: precisa do NSIS 3 (`apt install nsis`), Node.js, curl e unzip. Rode `instalador/compilar.sh`. Ele baixa o Node.js para Windows (conferindo o SHA-256 oficial) e as bibliotecas de produção para Windows.
- **APK**: precisa do JDK 17 e do Android SDK com `build-tools;35.0.0` e `platforms;android-35`. Rode `ANDROID_HOME=/caminho/do/sdk android/compilar.sh`.
  A chave de assinatura é `android/chave.jks` (senha padrão `hortifruti`, troque com `SENHA_CHAVE`). Guarde essa chave: o Android só instala uma versão nova por cima se ela tiver a mesma assinatura.
