/**
 * Emojis curados do picker do chat (~300), com nome e palavras-chave em português.
 * Carregado com `import()` dinâmico (chunk separado). Sem dependências.
 *
 * Regras de curadoria: no máximo Emoji 13 (suporte amplo), sem sequências ZWJ nem seletores de
 * variação instáveis (a única exceção é o coração vermelho, exigido para reações). Sem duplicatas.
 */

export type EmojiCategory = {
  id: string;
  label: string;
  emojis: { char: string; name: string; keywords: string[] }[];
};

/** [emoji, nome, palavras-chave] — forma compacta para manter o chunk pequeno. */
type Row = readonly [string, string, string];

function build(id: string, label: string, rows: readonly Row[]): EmojiCategory {
  return {
    id,
    label,
    emojis: rows.map(([char, name, kw]) => ({ char, name, keywords: kw.split(",").filter(Boolean) })),
  };
}

const CARINHAS: readonly Row[] = [
  ["😀", "sorriso", "feliz,alegre,sorrir,rosto"],
  ["😃", "sorriso aberto", "feliz,alegre,animado,contente"],
  ["😄", "sorriso com olhos felizes", "feliz,alegre,rir,contente"],
  ["😁", "sorriso largo", "feliz,dentes,animado,alegre"],
  ["😆", "gargalhada", "rir,risada,feliz,kkk"],
  ["😅", "risada com suor", "alivio,nervoso,rir,ufa"],
  ["😂", "risada", "rir,chorar de rir,kkk,engracado,hahaha,gargalhada"],
  ["🤣", "rolando de rir", "risada,kkk,engracado,morrendo de rir,rir"],
  ["🙂", "sorriso leve", "simpatico,ok,sutil"],
  ["🙃", "rosto de cabeca para baixo", "ironia,brincadeira,sarcasmo,bobo"],
  ["😉", "piscadinha", "piscar,flerte,combinado,brincadeira"],
  ["😊", "sorriso fofo", "feliz,timido,contente,carinho,corado"],
  ["😇", "anjinho", "anjo,inocente,bonzinho,abencoado"],
  ["🥰", "apaixonado", "amor,carinho,coracoes,adoro,fofo"],
  ["😍", "olhos de coracao", "amei,apaixonado,adorei,lindo,amor"],
  ["🤩", "deslumbrado", "uau,estrelas,incrivel,fantastico,surpreso"],
  ["😘", "beijinho", "beijo,carinho,amor,tchau"],
  ["😗", "beijo", "assobio,biquinho"],
  ["😚", "beijo com olhos fechados", "carinho,beijinho,fofo"],
  ["😋", "delicia", "gostoso,saboroso,comida,saborear,hum"],
  ["😛", "lingua de fora", "brincadeira,bobo,careta"],
  ["😜", "piscadinha com lingua", "brincadeira,maluco,zoeira,careta"],
  ["🤪", "maluquinho", "doido,louco,zoeira,bagunca"],
  ["😝", "lingua e olhos fechados", "careta,zoeira,brincadeira"],
  ["🤑", "dinheiro", "rico,grana,cifrao,ganhar"],
  ["🤗", "abraco", "abracar,carinho,acolhida,gratidao"],
  ["🤭", "boca tapada", "risinho,ops,segredo,fofoca"],
  ["🤫", "silencio", "shh,segredo,quieto,psiu"],
  ["🤔", "pensando", "duvida,hum,refletir,pensativo,sera"],
  ["🤐", "boca fechada", "segredo,ziper,calado,quieto"],
  ["🤨", "sobrancelha levantada", "desconfiado,duvida,cetico,hum"],
  ["😐", "neutro", "sem graca,indiferente,serio,nada"],
  ["😑", "sem expressao", "tedio,impaciente,indiferente"],
  ["😶", "sem boca", "mudo,calado,sem palavras,silencio"],
  ["😏", "sorriso de lado", "malicioso,convencido,sedutor,ironico"],
  ["😒", "desanimado", "tedio,chateado,desdem,insatisfeito"],
  ["🙄", "revirando os olhos", "impaciencia,tedio,ironia,nossa"],
  ["😬", "constrangido", "nervoso,ops,vergonha,apertado"],
  ["😌", "aliviado", "paz,tranquilo,calmo,relaxado,gratidao"],
  ["😔", "pensativo triste", "triste,desanimado,cabisbaixo"],
  ["😪", "sonolento", "sono,cansado,bocejo,dormir"],
  ["😴", "dormindo", "sono,zzz,cansado,dormir,soneca"],
  ["😷", "mascara", "doente,gripe,saude,resfriado"],
  ["🤒", "febre", "doente,termometro,gripe,mal"],
  ["🤕", "machucado", "curativo,dor,lesao,ferido,atadura"],
  ["🤢", "enjoado", "nausea,nojo,passando mal"],
  ["🥵", "calor", "quente,suando,fogo,vermelho"],
  ["🥶", "frio", "gelado,congelando,tremendo"],
  ["🥴", "tonto", "zonzo,bebado,confuso"],
  ["😵", "tontura", "desmaiado,atordoado,nocaute"],
  ["🤯", "cabeca explodindo", "mente explodida,chocado,uau,surpreso"],
  ["🤠", "vaqueiro", "chapeu,cowboy,fazenda"],
  ["🥳", "festa", "comemorar,aniversario,parabens,celebrar,balao"],
  ["😎", "legal", "oculos escuros,estiloso,cool,descolado,tranquilo"],
  ["🤓", "nerd", "estudioso,oculos,inteligente,cdf"],
  ["🧐", "monoculo", "investigando,curioso,analisando,hum"],
  ["😕", "confuso", "duvida,sem entender,desconcertado"],
  ["😟", "preocupado", "aflito,ansioso,medo,receio"],
  ["🙁", "triste", "chateado,desapontado,aborrecido"],
  ["😮", "boca aberta", "uau,surpresa,espanto,nossa,chocado"],
  ["😲", "espantado", "surpreso,chocado,uau,nossa,pasmo"],
  ["😳", "envergonhado", "vergonha,corado,constrangido,surpreso"],
  ["🥺", "carinha pidona", "saudade,por favor,fofo,suplicando,pedindo"],
  ["😨", "assustado", "medo,susto,pavor,aflito"],
  ["😰", "ansioso com suor", "nervoso,preocupado,medo,tenso"],
  ["😥", "aliviado triste", "decepcionado,desapontado,suor"],
  ["😢", "chorando", "lagrima,triste,choro,saudade"],
  ["😭", "chorando muito", "choro,lagrimas,desespero,triste,emocionado"],
  ["😱", "gritando de medo", "susto,terror,assustado,aterrorizado,nossa"],
  ["😩", "exausto", "cansado,sofrimento,desespero,nao aguento"],
  ["😫", "esgotado", "cansaco,estresse,exausto"],
  ["🥱", "bocejo", "sono,tedio,cansado,sono"],
  ["😤", "bufando", "raiva,determinado,irritado,triunfo"],
  ["😡", "furioso", "raiva,bravo,irritado,nervoso"],
  ["😠", "bravo", "raiva,zangado,irritado,chateado"],
  ["🤬", "xingando", "palavrao,raiva,furioso,furia"],
  ["😈", "diabinho", "travesso,malvado,demonio,levado"],
  ["💀", "caveira", "morri,morto,kkk,esqueleto,perigo"],
  ["💩", "cocô", "cocozinho,bobagem,fezes,coco"],
  ["🤡", "palhaco", "circo,piada,bobo"],
  ["👻", "fantasma", "assombracao,boo,halloween,susto"],
  ["🤖", "robo", "tecnologia,maquina,ia"],
  ["🙈", "macaco nao vejo", "vergonha,macaquinho,nao olhei,timido"],
  ["🙊", "macaco nao falo", "segredo,ops,macaquinho,calado"],
];

const GESTOS: readonly Row[] = [
  ["👍", "joia", "positivo,legal,curtir,like,ok,concordo,sim,beleza"],
  ["👎", "nao curti", "negativo,dislike,ruim,discordo,nao"],
  ["👏", "palmas", "aplauso,parabens,aplaudir,bravo,muito bem"],
  ["🙌", "maos para cima", "comemorar,aleluia,vitoria,festa,celebracao"],
  ["👐", "maos abertas", "abraco,aberto,oferecer"],
  ["🤝", "aperto de maos", "acordo,parceria,cumprimento,combinado,respeito"],
  ["🙏", "maos juntas", "obrigado,gratidao,por favor,oracao,axe,agradecer,oss,reza"],
  ["🤞", "dedos cruzados", "boa sorte,torcendo,esperanca,sorte"],
  ["🤟", "te amo", "amor,rock,gesto,carinho"],
  ["🤘", "rock", "chifres,metal,rock and roll"],
  ["🤙", "me liga", "telefone,hang loose,e ai,fala,shaka,tranquilo"],
  ["👌", "ok", "perfeito,beleza,otimo,tudo bem"],
  ["👈", "apontando para esquerda", "esquerda,aponte,olha"],
  ["👉", "apontando para direita", "direita,aponte,olha"],
  ["👆", "apontando para cima", "cima,aponte,olha,subir"],
  ["👇", "apontando para baixo", "baixo,aponte,olha,descer"],
  ["✋", "mao levantada", "pare,alto,oi,espera,high five"],
  ["🤚", "costas da mao", "pare,mao,levantada"],
  ["👋", "tchau", "oi,ola,acenando,adeus,cumprimento,aceno"],
  ["💪", "forca", "braco,musculo,biceps,academia,treino,forte,malhar"],
  ["🦶", "pe", "pezinho,chute,perna"],
  ["🦵", "perna", "chute,joelho,membro"],
  ["👀", "olhos", "olhar,ver,atento,reparou,de olho"],
  ["👂", "orelha", "ouvir,escutar,som"],
  ["🧠", "cerebro", "inteligencia,mente,pensar,estrategia"],
  ["🙋", "pessoa levantando a mao", "pergunta,eu,presente,duvida,voluntario"],
  ["🙆", "pessoa fazendo ok", "gesto,tudo bem,ok"],
  ["🙅", "pessoa fazendo nao", "proibido,negar,nao pode,cruzado"],
  ["🤷", "dando de ombros", "nao sei,tanto faz,sei la,duvida"],
  ["🤦", "mao na testa", "facepalm,vergonha,nao acredito,erro"],
  ["🙇", "reverencia", "pedindo desculpas,respeito,agradecimento,saudacao"],
  ["🧘", "meditando", "paz,yoga,calma,zen,respirar"],
  ["💃", "danca", "dancarina,festa,baile,samba,dancando"],
  ["🕺", "homem dancando", "danca,festa,balada,baile,dancando"],
  ["🏃", "correndo", "corrida,pressa,treino,atleta,correr"],
  ["🚶", "andando", "caminhada,passeio,caminhar"],
  ["🤸", "estrela", "au,cambalhota,ginastica,acrobacia,capoeira,estrela"],
  ["🤼", "lutadores", "luta,briga,jogo,jiu jitsu,combate,treino"],
  ["🤹", "malabarismo", "malabarista,circo,equilibrio,habilidade"],
  ["🧗", "escalando", "escalada,montanha,aventura"],
  ["👶", "bebe", "crianca,nenem,filho,recem nascido"],
  ["👧", "menina", "crianca,garota,filha,aluna"],
  ["👦", "menino", "crianca,garoto,filho,aluno"],
  ["👩", "mulher", "senhora,moca,aluna,professora"],
  ["👨", "homem", "senhor,rapaz,aluno,professor"],
  ["🧑", "pessoa", "adulto,gente,aluno"],
  ["👴", "idoso", "avo,senhor,mestre,velho"],
  ["👵", "idosa", "avo,senhora,velha"],
  ["💁", "pessoa dando informacao", "informacao,balcao,atendimento"],
];

const CORACOES: readonly Row[] = [
  ["❤️", "coração", "amor,paixao,vermelho,coracao,amei,carinho"],
  ["🧡", "coração laranja", "amor,carinho,coracao,amizade"],
  ["💛", "coração amarelo", "amor,carinho,coracao,amizade"],
  ["💚", "coração verde", "amor,carinho,coracao,natureza,brasil"],
  ["💙", "coração azul", "amor,carinho,coracao,confianca"],
  ["💜", "coração roxo", "amor,carinho,coracao"],
  ["🖤", "coração preto", "amor,coracao,luto,escuro"],
  ["🤍", "coração branco", "amor,carinho,coracao,paz"],
  ["🤎", "coração marrom", "amor,carinho,coracao"],
  ["💔", "coração partido", "tristeza,saudade,desilusao,coracao quebrado"],
  ["💕", "dois corações", "amor,carinho,coracoes,casal"],
  ["💞", "corações girando", "amor,carinho,coracoes"],
  ["💓", "coração batendo", "amor,pulsacao,batida,coracao"],
  ["💗", "coração crescendo", "amor,carinho,coracao,rosa"],
  ["💖", "coração brilhante", "amor,carinho,coracao,brilho"],
  ["💘", "coração com flecha", "cupido,amor,apaixonado,paixao"],
  ["💝", "coração com laço", "presente,amor,carinho,coracao"],
  ["🔥", "fogo", "quente,chama,incendio,pegando fogo,bom,massa,hot"],
  ["✨", "brilho", "estrelinhas,magia,axe,brilhante,novo,limpo"],
  ["⭐", "estrela", "favorito,brilho,destaque,estrelinha,nota"],
  ["🌟", "estrela brilhante", "brilho,destaque,estrelinha,sucesso"],
  ["💫", "estrela cadente", "tontura,brilho,estrelas,magia"],
  ["💥", "explosão", "boom,impacto,colisao,pow,estouro"],
  ["💯", "cem pontos", "perfeito,nota maxima,top,100,excelente"],
  ["✅", "confirmado", "certo,feito,ok,pronto,verde,concluido,sim"],
  ["❌", "erro", "errado,nao,cancelar,x,negado,fechar"],
  ["❓", "interrogação", "duvida,pergunta,pergunta,que"],
  ["❗", "exclamação", "atencao,importante,alerta,aviso"],
  ["➕", "mais", "adicionar,somar,positivo"],
  ["🔴", "círculo vermelho", "vermelho,bolinha,ao vivo,parar"],
  ["🟢", "círculo verde", "verde,bolinha,online,ok,liberado"],
  ["🟡", "círculo amarelo", "amarelo,bolinha,atencao"],
  ["🔵", "círculo azul", "azul,bolinha"],
  ["🔔", "sino", "notificacao,aviso,alerta,lembrete"],
  ["💤", "zzz", "sono,dormindo,soneca,cansado"],
  ["💬", "balão de fala", "mensagem,conversa,chat,comentario,falar"],
  ["💭", "balão de pensamento", "pensamento,ideia,pensando,sonho"],
  ["🆗", "ok", "certo,tudo bem,combinado,beleza"],
  ["🔝", "topo", "top,primeiro,cima,seta"],
  ["🆕", "novo", "novidade,lancamento"],
];

const FESTA: readonly Row[] = [
  ["🎉", "parabéns", "festa,comemoracao,confete,celebrar,aniversario,tada"],
  ["🎊", "bola de confete", "festa,comemoracao,celebracao,confete"],
  ["🎈", "balão", "festa,aniversario,bexiga,comemoracao"],
  ["🎁", "presente", "aniversario,surpresa,natal,mimo,pacote"],
  ["🎂", "bolo de aniversário", "parabens,festa,doce,vela,aniversario"],
  ["🎀", "laço", "fita,presente,enfeite,fofo"],
  ["🎆", "fogos de artifício", "festa,ano novo,comemoracao,show"],
  ["🎇", "faíscas", "fogos,festa,brilho,comemoracao"],
  ["🏆", "troféu", "campeao,vitoria,premio,copa,campeonato,taca,ganhador"],
  ["🥇", "medalha de ouro", "primeiro lugar,vitoria,campeao,ouro,vencedor"],
  ["🥈", "medalha de prata", "segundo lugar,prata,vice"],
  ["🥉", "medalha de bronze", "terceiro lugar,bronze,podio"],
  ["🏅", "medalha", "premio,esporte,conquista,vencedor"],
  ["🥋", "kimono", "uniforme,oss,abada,artes marciais,luta,capoeira,judo,treino,roupa"],
  ["🥊", "luva de boxe", "luta,boxe,combate,treino"],
  ["⚽", "bola de futebol", "futebol,esporte,jogo,bola,gol"],
  ["🏀", "bola de basquete", "basquete,esporte,jogo,bola"],
  ["🏐", "bola de vôlei", "volei,esporte,jogo,bola"],
  ["🏈", "futebol americano", "esporte,jogo,bola"],
  ["⚾", "beisebol", "esporte,jogo,bola"],
  ["🎾", "tênis", "esporte,raquete,jogo,bola"],
  ["🏓", "pingue-pongue", "tenis de mesa,esporte,jogo,raquete"],
  ["🎯", "alvo", "mira,objetivo,meta,acertou,dardo,foco"],
  ["🏹", "arco e flecha", "arqueiro,esporte,mira,flecha"],
  ["🏊", "nadando", "natacao,piscina,esporte,nadar"],
  ["🚴", "ciclista", "bicicleta,pedalar,esporte,bike"],
  ["🏄", "surfando", "surfe,surf,onda,praia,esporte"],
  ["🏇", "corrida de cavalos", "cavalo,hipica,esporte"],
  ["🎮", "videogame", "jogo,controle,game,jogar"],
  ["🎲", "dado", "jogo,sorte,tabuleiro"],
  ["🧩", "quebra-cabeça", "peca,jogo,encaixar,solucao,puzzle"],
  ["🎪", "circo", "tenda,espetaculo,show,diversao"],
  ["🎭", "máscaras de teatro", "teatro,arte,drama,carnaval,peca"],
  ["🎨", "paleta de tintas", "arte,pintura,desenho,criativo,cores"],
  ["🧨", "bomba de festa", "fogos,explosivo,festa,estouro"],
  ["🚀", "foguete", "bora,lancamento,rapido,decolar,sucesso,vamos,crescer"],
  ["🌈", "arco-íris", "chuva,cores,esperanca,diversidade,festa"],
  ["🎓", "formatura", "graduacao,diploma,chapeu,estudo,formado"],
  ["👑", "coroa", "rei,rainha,mestre,campeao,realeza,vitoria"],
  ["💎", "diamante", "joia,precioso,valioso,brilhante"],
  ["🏁", "bandeira quadriculada", "chegada,corrida,fim,largada,final"],
];

const ANIMAIS: readonly Row[] = [
  ["🐶", "cachorro", "cao,cachorrinho,pet,au au,animal"],
  ["🐱", "gato", "gatinho,pet,miau,animal"],
  ["🐭", "rato", "camundongo,ratinho,animal"],
  ["🐹", "hamster", "ratinho,pet,animal"],
  ["🐰", "coelho", "coelhinho,pascoa,animal,fofo"],
  ["🦊", "raposa", "esperto,animal,bicho"],
  ["🐻", "urso", "ursinho,animal,bicho"],
  ["🐼", "panda", "urso,china,fofo,animal"],
  ["🐨", "coala", "australia,fofo,animal"],
  ["🐯", "tigre", "felino,forte,animal,bicho"],
  ["🦁", "leão", "rei,felino,forte,animal,coragem"],
  ["🐮", "vaca", "boi,leite,fazenda,animal"],
  ["🐷", "porco", "porquinho,fazenda,animal"],
  ["🐸", "sapo", "perereca,animal,verde,lagoa"],
  ["🐵", "macaco", "macaquinho,bicho,animal"],
  ["🐒", "macaco pulando", "macaquinho,bicho,animal,mico"],
  ["🐔", "galinha", "frango,fazenda,ave,animal"],
  ["🐧", "pinguim", "ave,gelo,frio,animal"],
  ["🐦", "passarinho", "ave,passaro,animal,piu"],
  ["🦅", "águia", "ave,voar,liberdade,forca,animal"],
  ["🦉", "coruja", "ave,sabedoria,noite,animal"],
  ["🦜", "papagaio", "arara,ave,tropical,brasil,animal"],
  ["🐴", "cavalo", "cavalinho,fazenda,animal,hipica"],
  ["🦄", "unicórnio", "magico,fantasia,fofo,arco-iris"],
  ["🐝", "abelha", "mel,inseto,trabalho,animal"],
  ["🦋", "borboleta", "inseto,leveza,animal,transformacao"],
  ["🐢", "tartaruga", "devagar,animal,lento,casco"],
  ["🐍", "cobra", "serpente,animal,perigo,veneno"],
  ["🐊", "jacaré", "crocodilo,animal,pantanal,reptil"],
  ["🐙", "polvo", "oceano,animal,mar,tentaculos"],
  ["🐬", "golfinho", "mar,oceano,animal,inteligente"],
  ["🐳", "baleia", "mar,oceano,animal,grande"],
  ["🦈", "tubarão", "mar,oceano,animal,perigo"],
  ["🐘", "elefante", "animal,grande,memoria,safari"],
  ["🦒", "girafa", "animal,alto,pescoco,safari"],
  ["🌱", "broto", "planta,crescimento,semente,novo,comeco,crescer"],
  ["🌿", "folhas", "planta,erva,natureza,verde"],
  ["🍀", "trevo", "sorte,quatro folhas,verde,sortudo"],
  ["🌳", "árvore", "natureza,floresta,planta,verde"],
  ["🌴", "palmeira", "praia,tropical,coqueiro,ferias,verao"],
  ["🌵", "cacto", "deserto,planta,espinho,sertao"],
  ["🌸", "flor de cerejeira", "flor,primavera,rosa,delicado"],
  ["🌹", "rosa", "flor,amor,romance,vermelha"],
  ["🌻", "girassol", "flor,sol,amarelo,alegria"],
  ["🌼", "margarida", "flor,jardim,amarela"],
  ["🍁", "folha de bordo", "outono,folha,canada"],
  ["🌞", "sol sorridente", "sol,dia,verao,calor,bom dia,luz"],
  ["🌙", "lua", "noite,crescente,boa noite,luar"],
  ["🌊", "onda", "mar,praia,agua,oceano,surfe"],
  ["⚡", "raio", "energia,rapido,eletricidade,trovao,forca,relampago"],
];

const COMIDA: readonly Row[] = [
  ["🍎", "maçã", "fruta,vermelha,saudavel,lanche"],
  ["🍌", "banana", "fruta,amarela,lanche,saudavel"],
  ["🍉", "melancia", "fruta,verao,refrescante"],
  ["🍇", "uva", "fruta,roxa,vinho"],
  ["🍓", "morango", "fruta,vermelha,doce"],
  ["🍍", "abacaxi", "fruta,tropical,amarelo"],
  ["🥭", "manga", "fruta,tropical,doce"],
  ["🍊", "laranja", "fruta,citrica,suco,tangerina"],
  ["🍋", "limão", "fruta,citrica,azedo,limonada,caipirinha"],
  ["🥥", "coco", "fruta,tropical,praia,agua de coco"],
  ["🍅", "tomate", "legume,vermelho,salada,molho"],
  ["🥕", "cenoura", "legume,laranja,saudavel"],
  ["🌽", "milho", "espiga,legume,pipoca,festa junina"],
  ["🥑", "abacate", "fruta,verde,saudavel,guacamole"],
  ["🍞", "pão", "padaria,cafe da manha,lanche,torrada"],
  ["🧀", "queijo", "lanche,laticinio,minas,pao de queijo"],
  ["🍳", "ovo frito", "cafe da manha,frigideira,ovo,cozinhar"],
  ["🥓", "bacon", "carne,cafe da manha,porco"],
  ["🍔", "hambúrguer", "lanche,fast food,sanduiche,carne"],
  ["🍟", "batata frita", "fritas,lanche,fast food"],
  ["🍕", "pizza", "comida,italiana,fatia,jantar"],
  ["🌭", "cachorro-quente", "lanche,salsicha,hot dog"],
  ["🌮", "taco", "comida,mexicana,lanche"],
  ["🥪", "sanduíche", "lanche,pao,fome,almoco"],
  ["🍗", "coxa de frango", "frango,carne,churrasco,comida"],
  ["🍖", "carne", "churrasco,osso,comida,almoco"],
  ["🍚", "arroz", "comida,prato,almoco,feijao"],
  ["🍝", "macarrão", "massa,espaguete,italiana,almoco"],
  ["🍣", "sushi", "japonesa,peixe,comida,jantar"],
  ["🍦", "sorvete", "doce,gelado,sobremesa,calor"],
  ["🍩", "rosquinha", "donut,doce,lanche,sobremesa"],
  ["🍪", "biscoito", "bolacha,doce,lanche,cookie"],
  ["🍰", "fatia de bolo", "bolo,doce,sobremesa,festa"],
  ["🍫", "chocolate", "doce,barra,sobremesa,cacau"],
  ["🍬", "bala", "doce,docinho,guloseima"],
  ["☕", "café", "cafezinho,bebida,manha,quente,xicara"],
  ["🍵", "chá", "bebida,xicara,quente,calma"],
  ["🥤", "copo com canudo", "refrigerante,suco,bebida,gelada"],
  ["🍺", "cerveja", "chopp,bebida,bar,churrasco"],
  ["🍻", "brinde com cervejas", "saude,comemorar,chopp,festa,bar"],
  ["🥂", "brinde", "taças,champanhe,comemorar,saude,festa"],
  ["🍷", "vinho", "taça,bebida,jantar"],
  ["💧", "gota", "agua,hidratacao,suor,molhado,beber"],
];

const OBJETOS: readonly Row[] = [
  ["🎶", "notas musicais", "musica,cantar,som,melodia,cancao,roda,cantoria"],
  ["🎵", "nota musical", "musica,som,melodia,cantar"],
  ["🥁", "tambor", "bateria,atabaque,ritmo,percussao,batuque,musica"],
  ["🎸", "guitarra", "violao,rock,musica,instrumento"],
  ["🎹", "teclado", "piano,musica,instrumento"],
  ["🎺", "trompete", "musica,instrumento,sopro,fanfarra"],
  ["🎷", "saxofone", "musica,instrumento,jazz,sopro"],
  ["🎻", "violino", "musica,instrumento,orquestra"],
  ["🎤", "microfone", "cantar,karaoke,show,voz,musica"],
  ["🎧", "fone de ouvido", "musica,ouvir,som,audio,headphone"],
  ["📻", "rádio", "musica,som,transmissao,ouvir"],
  ["📱", "celular", "telefone,smartphone,mensagem,app"],
  ["💻", "notebook", "computador,trabalho,laptop,estudo"],
  ["📷", "câmera", "foto,fotografia,imagem,registro"],
  ["📸", "câmera com flash", "foto,selfie,fotografia,registro"],
  ["🎥", "câmera de cinema", "video,filme,gravacao,filmar"],
  ["📺", "televisão", "tv,video,programa,assistir"],
  ["💡", "lâmpada", "ideia,luz,inspiracao,dica,solucao"],
  ["🔑", "chave", "acesso,senha,abrir,segredo"],
  ["🔒", "cadeado", "seguranca,trancado,privado,fechado"],
  ["📚", "livros", "estudo,leitura,biblioteca,escola,aprender"],
  ["📖", "livro aberto", "leitura,estudo,historia,ler"],
  ["📝", "bloco de notas", "anotacao,escrever,lista,lembrete,tarefa"],
  ["📅", "calendário", "data,agenda,evento,dia,aula,compromisso"],
  ["⏰", "despertador", "hora,alarme,acordar,atraso,tempo,horario"],
  ["⌚", "relógio", "hora,pulso,tempo,horario"],
  ["💰", "saco de dinheiro", "grana,dinheiro,riqueza,pagamento"],
  ["💵", "dinheiro", "nota,dolar,grana,pagamento"],
  ["🛒", "carrinho de compras", "mercado,loja,comprar,compras"],
  ["🚗", "carro", "automovel,carona,transporte,dirigir"],
  ["🚌", "ônibus", "transporte,viagem,coletivo"],
  ["🚲", "bicicleta", "bike,pedalar,transporte,esporte"],
  ["🏠", "casa", "lar,moradia,residencia,em casa"],
  ["🏫", "escola", "colegio,estudo,academia,aula"],
  ["📍", "alfinete", "local,endereco,localizacao,mapa,lugar,ponto"],
  ["🧭", "bússola", "direcao,norte,orientacao,caminho"],
  ["📢", "megafone", "aviso,anuncio,comunicado,novidade,alerta"],
  ["🔊", "som alto", "volume,alto-falante,audio,barulho"],
  ["👕", "camiseta", "roupa,uniforme,camisa,abada"],
  ["👟", "tênis", "calcado,sapato,esporte,corrida,treino"],
  ["🧢", "boné", "chapeu,bone,estilo,sol"],
  ["💍", "anel", "joia,casamento,alianca,noivado"],
  ["🔦", "lanterna", "luz,escuro,iluminar,procurar"],
];

// A bandeira quadriculada (🏁) fica em "Festa e esporte".
const BANDEIRAS: readonly Row[] = [
  ["🇧🇷", "Brasil", "bandeira,brasileiro,pais,verde e amarelo,patria"],
  ["🚩", "bandeira vermelha", "alerta,marcador,aviso,denuncia"],
];

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  build("carinhas", "Carinhas", CARINHAS),
  build("gestos", "Gestos e pessoas", GESTOS),
  build("coracoes", "Corações e símbolos", CORACOES),
  build("festa", "Festa e esporte", FESTA),
  build("animais", "Animais e natureza", ANIMAIS),
  build("comida", "Comida", COMIDA),
  build("objetos", "Objetos e música", OBJETOS),
  build("bandeiras", "Bandeiras", BANDEIRAS),
];

/** Minúsculas e sem acento, para comparar "coracao" com "coração". */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

type Indexed = { char: string; name: string; normName: string; normKeywords: string[] };

let index: Indexed[] | null = null;

function getIndex(): Indexed[] {
  if (!index) {
    index = EMOJI_CATEGORIES.flatMap((cat) =>
      cat.emojis.map((e) => ({
        char: e.char,
        name: e.name,
        normName: normalize(e.name),
        normKeywords: e.keywords.map(normalize),
      })),
    );
  }
  return index;
}

/**
 * Busca por nome e palavras-chave (português, sem acento e sem diferenciar caixa).
 * Relevância: nome começa com a busca < palavra do nome começa < palavra-chave começa < nome contém < palavra-chave contém.
 * No máximo 60 resultados, na ordem do catálogo dentro do mesmo nível.
 */
export function searchEmojis(query: string): { char: string; name: string }[] {
  const q = normalize(query);
  if (!q) return [];
  const scored: { char: string; name: string; score: number; order: number }[] = [];
  const seen = new Set<string>();
  getIndex().forEach((e, order) => {
    if (seen.has(e.char)) return;
    let score = -1;
    if (e.normName.startsWith(q)) score = 0;
    else if (e.normName.split(" ").some((w) => w.startsWith(q))) score = 1;
    else if (e.normKeywords.some((k) => k.startsWith(q))) score = 2;
    else if (e.normName.includes(q)) score = 3;
    else if (e.normKeywords.some((k) => k.includes(q))) score = 4;
    if (score >= 0) {
      seen.add(e.char);
      scored.push({ char: e.char, name: e.name, score, order });
    }
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, 60).map(({ char, name }) => ({ char, name }));
}
