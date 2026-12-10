# Configuração do painel administrativo

O painel em `/admin` usa Netlify Functions e Supabase. O painel administrativo não usa a chave `service_role`; o backend de agendamento exige essa chave somente no ambiente server-side da Netlify.

## 1. Criar e configurar o Supabase

1. Crie um projeto Supabase e guarde as credenciais no gerenciador de segredos, não no Git.
2. No SQL Editor, execute a migração `supabase/migrations/20261123000000_secure_catalog.sql`.
3. Para habilitar agendamentos, execute também o conteúdo completo de `supabase/migrations/20261210000000_secure_booking.sql`. A migração atualiza o esquema com preços e cadastra os serviços fornecidos, sem duplicar nomes já existentes. Se você já executou uma versão anterior desse arquivo, execute novamente a versão atualizada.
4. Em Authentication, desative a criação pública de contas. Convide somente as pessoas que administrarão a loja.
5. Exija MFA TOTP nas configurações de autenticação. O painel também bloqueia operações administrativas sem uma sessão MFA de nível AAL2.
6. Para cada pessoa autorizada, copie o UUID da conta e insira-o manualmente pelo SQL Editor:

   ```sql
   insert into public.admin_users (user_id)
   values ('UUID-DA-CONTA-CONVIDADA');
   ```

   A tabela não permite que o navegador conceda ou altere permissões.

## 2. Configurar a Netlify

Cadastre estas variáveis no ambiente de produção da Netlify:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — usada somente pelas funções server-side do agendamento; nunca a exponha no frontend
- `ADMIN_ALLOWED_ORIGIN` — somente a origem do site, por exemplo `https://seu-site.netlify.app`
- `ADMIN_SESSION_SECRET` — segredo aleatório de 32 bytes, codificado em 64 caracteres hexadecimais; assina o prazo máximo das sessões administrativas
- `BOOKING_GOOGLE_CLIENT_ID`
- `BOOKING_GOOGLE_CLIENT_SECRET`
- `BOOKING_TOKEN_ENCRYPTION_KEY` — chave aleatória de 32 bytes em hexadecimal, usada para criptografar o refresh token do Google

Gere o segredo localmente com Node.js e cadastre a saída diretamente no gerenciador de variáveis da Netlify:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Gere valores separados para `ADMIN_SESSION_SECRET` e `BOOKING_TOKEN_ENCRYPTION_KEY`. Não compartilhe nem versione esses valores. Alterar o segredo de sessão invalida as sessões administrativas existentes; alterar a chave de criptografia impede a leitura do token Google já salvo, exigindo reconexão do calendário.

Essas variáveis são lidas por funções no servidor e não usam o prefixo `VITE_`. Nunca cadastre o segredo de sessão, o segredo OAuth, a chave de criptografia ou a chave `service_role` no frontend.

### Conectar o Google Calendar

1. No Google Cloud, habilite a Google Calendar API e configure a tela de consentimento OAuth com os escopos de leitura de disponibilidade e criação de eventos.
2. Crie um cliente OAuth do tipo Web. Cadastre como URI de redirecionamento autorizada:
   `https://SEU-DOMINIO/.netlify/functions/booking-calendar?action=callback`
3. Salve o Client ID e o Client Secret exclusivamente nas variáveis da Netlify. No painel, conecte o calendário e cadastre serviços e horários antes de ativar os agendamentos.
4. A chave `SUPABASE_SERVICE_ROLE_KEY` é necessária para os procedimentos internos de reserva e para ler as credenciais criptografadas do Google Calendar. O backend usa essa chave somente dentro de Netlify Functions; chamadas do navegador não recebem essa permissão.
5. Cada agendamento cria um evento com notificações do Google Calendar no app 24 horas e 2 horas antes. O endereço `mazestudiom@gmail.com` recebe o convite do evento com os detalhes do agendamento; ao cancelar pelo painel, o backend remove o evento e notifica esse endereço. Se a API do Google estiver indisponível, o painel informa que a remoção precisa de revisão.

Depois, publique uma nova implantação. Para desenvolvimento local, use `netlify dev` após configurar as mesmas variáveis em um arquivo `.env` local, que não deve ser enviado ao Git. O servidor Vite isolado não executa as funções seguras.

## 3. Limites conhecidos

- O projeto Supabase, os convites, as regras de autenticação, os segredos da Netlify e os backups precisam ser configurados no painel de cada serviço.
- Configure limites de tentativas, CAPTCHA quando apropriado, SMTP próprio e proteção contra abuso na autenticação do Supabase. O envio de recuperação usa os limites nativos do Supabase; o repositório não implementa rate limiting distribuído.
- Imagens ficam em um bucket privado; o servidor valida tamanho, formato e assinatura básica antes do envio. Não há varredura antivírus.
- As políticas de banco e armazenamento estão na migração. Elas ainda precisam ser aplicadas e testadas no projeto Supabase de destino antes de disponibilizar o painel.
- O agendamento começa desativado e sem expediente configurado. A migração cadastra os 13 serviços informados, usando o maior tempo estimado para evitar sobreposição; o combo Corte + Escova fica com 90 minutos. Configure os dias e horários e conecte o calendário no painel antes de ativar. Cada reserva é revalidada no servidor; o banco cria um bloqueio temporário atômico, limita tentativas por IP e impede novo agendamento pelo mesmo telefone até a meia-noite posterior ao atendimento.
- Perfumes e roupas publicados no painel aparecem nas respectivas vitrines após atualizar o catálogo e o cache (até 6 minutos). Rascunhos não são exibidos. O estoque público é informativo e não reserva unidades.
- Não há pagamento, pedidos, envio ou venda integrada. A sacola da loja continua demonstrativa; o painel não processa transações.

## 4. Controles de segurança existentes

- `/admin` é uma rota pública que mostra apenas o formulário de entrada quando não há sessão; esconder ou conhecer a URL não concede acesso.
- Cada função administrativa valida a sessão no servidor, confirma a conta em `admin_users` e exige AAL2 para operações do painel. A sessão usa cookie HttpOnly, SameSite=Strict, assinatura do prazo e validade limitada. O banco também aplica RLS e validações nas funções SQL.
- IDs enviados pelo navegador são validados, mas não concedem permissão: as operações continuam sujeitas à identidade, MFA e políticas do banco.
- A chave publishable/anon não é uma credencial de administrador. O painel usa sessão, MFA e RLS; as operações internas de reserva usam a chave `service_role` exclusivamente no backend e não são autorizadas para o navegador.
- Segredos de servidor ficam nas variáveis da Netlify e não devem ser incluídos no Git. Código JavaScript enviado ao navegador pode ser inspecionado; a segurança não depende de esconder a implementação.
- Entradas são validadas no servidor e no banco, e o React escapa texto renderizado. Isso reduz riscos comuns de injeção, mas não substitui atualizações, monitoramento, revisão de dependências e configuração segura dos provedores.
- Não existem pedidos, cupons nem integração de pagamento. Não se deve apresentar a sacola demonstrativa como venda real; uma integração futura precisará validar preços e estoque no servidor e confirmar pagamentos por webhook do provedor.
