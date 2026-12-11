const API_URL = 'https://script.google.com/macros/s/AKfycbxtkblxWePoSagq6MQDYucdrSfA915tqlT4um8gkO2QWQnmsmeQpQTUruJj76tKxort/exec';

let db = null;
let usuarioAtual = null;
let alojamentosBase = [];
let itensBase = [];
let vistoriaAtual = null;
let respostasAtuais = {};
let cacheAdmin = { vistorias: [], usuarios: [], alojamentos: [] };

window.addEventListener('DOMContentLoaded', async () => {
  registrarServiceWorker();
  atualizarStatusRede();
  window.addEventListener('online', () => { atualizarStatusRede(); sincronizarFila(true); });
  window.addEventListener('offline', atualizarStatusRede);

  db = await abrirIndexedDB();
  await restaurarSessaoLocal();
  await atualizarBadgeFila();
});

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function atualizarStatusRede() {
  const el = document.getElementById('netStatus');
  if (navigator.onLine) {
    el.textContent = '🟢 Online';
    el.className = 'net-badge net-online';
  } else {
    el.textContent = '🟠 Offline';
    el.className = 'net-badge net-offline';
  }
}

/* ================= INDEXED DB ================= */
function abrirIndexedDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('VistoriaAGR_DB', 1);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains('config')) database.createObjectStore('config', { keyPath: 'key' });
      if (!database.objectStoreNames.contains('fila_envio')) database.createObjectStore('fila_envio', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function salvarStore(storeName, data) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(data);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function lerStore(storeName, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  });
}

function listarFilaEnvio() {
  return new Promise((resolve) => {
    const tx = db.transaction('fila_envio', 'readonly');
    const req = tx.objectStore('fila_envio').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

function removerDaFila(id) {
  return new Promise((resolve) => {
    const tx = db.transaction('fila_envio', 'readwrite');
    tx.objectStore('fila_envio').delete(id);
    tx.oncomplete = () => resolve();
  });
}

/* ================= LOGIN E SESSÃO ================= */
async function fazerLogin() {
  const login = document.getElementById('inputLogin').value.trim().toLowerCase();
  const senha = document.getElementById('inputSenha').value.trim();
  const msg = document.getElementById('loginMsg');
  const btn = document.getElementById('btnLogin');

  if (!login || !senha) {
    msg.textContent = 'Preencha login e senha.';
    return;
  }

  msg.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Conectando...';

  if (navigator.onLine) {
    try {
      const url = `${API_URL}?action=login&login=${encodeURIComponent(login)}&senha=${encodeURIComponent(senha)}`;
      const res = await fetch(url, { redirect: 'follow' });
      const data = await res.json();

      if (data.status !== 'ok') {
        msg.textContent = data.message || 'Falha na autenticação.';
        btn.disabled = false;
        btn.textContent = 'Entrar e Sincronizar Base';
        return;
      }

      usuarioAtual = { ...data.usuario, senhaCache: senha };
      alojamentosBase = data.alojamentos || [];
      itensBase = data.itensBase || [];

      await salvarStore('config', { key: 'sessao', value: usuarioAtual });
      await salvarStore('config', { key: 'alojamentos', value: alojamentosBase });
      await salvarStore('config', { key: 'itensBase', value: itensBase });

      configurarInterfacePorPerfil();
      abrirTelaHome();
    } catch (err) {
      msg.textContent = 'Erro de conexão com a planilha. Verifique sua internet.';
    }
  } else {
    const sessaoSalva = await lerStore('config', 'sessao');
    if (sessaoSalva && sessaoSalva.login === login && sessaoSalva.senhaCache === senha) {
      usuarioAtual = sessaoSalva;
      alojamentosBase = (await lerStore('config', 'alojamentos')) || [];
      itensBase = (await lerStore('config', 'itensBase')) || [];
      configurarInterfacePorPerfil();
      abrirTelaHome();
    } else {
      msg.textContent = 'Sem internet. É necessário fazer o primeiro login conectado.';
    }
  }

  btn.disabled = false;
  btn.textContent = 'Entrar e Sincronizar Base';
}

async function restaurarSessaoLocal() {
  const sessaoSalva = await lerStore('config', 'sessao');
  if (sessaoSalva) {
    usuarioAtual = sessaoSalva;
    alojamentosBase = (await lerStore('config', 'alojamentos')) || [];
    itensBase = (await lerStore('config', 'itensBase')) || [];
    configurarInterfacePorPerfil();
    abrirTelaHome();

    if (navigator.onLine && sessaoSalva.senhaCache) {
      try {
        const url = `${API_URL}?action=login&login=${encodeURIComponent(sessaoSalva.login)}&senha=${encodeURIComponent(sessaoSalva.senhaCache)}`;
        const res = await fetch(url, { redirect: 'follow' });
        const data = await res.json();
        if (data.status === 'ok') {
          alojamentosBase = data.alojamentos || [];
          itensBase = data.itensBase || [];
          await salvarStore('config', { key: 'alojamentos', value: alojamentosBase });
          await salvarStore('config', { key: 'itensBase', value: itensBase });
          abrirTelaHome();
        }
      } catch (e) {}
    }
  }
}

function configurarInterfacePorPerfil() {
  const nav = document.getElementById('adminNav');
  if (usuarioAtual && (usuarioAtual.acessoTotal || String(usuarioAtual.perfil).toLowerCase() === 'administrador')) {
    nav.classList.remove('hidden');
  } else {
    nav.classList.add('hidden');
  }
}

async function sair() {
  if (!confirm('Deseja encerrar a sessão atual?')) return;
  await salvarStore('config', { key: 'sessao', value: null });
  usuarioAtual = null;
  document.getElementById('adminNav').classList.add('hidden');
  esconderTodasTelas();
  document.getElementById('viewLogin').classList.remove('hidden');
}

function esconderTodasTelas() {
  ['viewLogin', 'viewHome', 'viewChecklist', 'viewAdminRelatorios', 'viewAdminObras', 'viewAdminUsuarios'].forEach(id => {
    document.getElementById(id).classList.add('hidden');
  });
}

function abrirTelaHome() {
  esconderTodasTelas();
  document.getElementById('viewHome').classList.remove('hidden');
  document.getElementById('userInfoHeader').textContent =
    `Usuário: ${usuarioAtual.login.toUpperCase()} (${usuarioAtual.perfil})`;

  const sel = document.getElementById('selectAlojamento');
  sel.innerHTML = '<option value="">-- Selecione o Alojamento --</option>';
  alojamentosBase.forEach((a) => {
    const opt = document.createElement('option');
    opt.value = a.ID_Alojamento;
    opt.textContent = `${a.ID_Alojamento} - ${a.Obra || ''} (${a.Municipio_UF || ''})`;
    sel.appendChild(opt);
  });

  vistoriaAtual = {
    ID_Vistoria: 'VIST-' + Date.now(),
    Foto_Frontal_Externa: ''
  };
  document.getElementById('previewFotoFrontal').classList.add('hidden');
  document.getElementById('inputFotoFrontal').value = '';
}

/* ================= NAVEGAÇÃO E FUNÇÕES DO ADMINISTRADOR ================= */
function alternarAbaAdmin(aba) {
  ['tabVistoria', 'tabRelatorios', 'tabObras', 'tabUsuarios'].forEach(id => {
    document.getElementById(id).classList.remove('active');
  });

  if (aba === 'vistoria') {
    document.getElementById('tabVistoria').classList.add('active');
    abrirTelaHome();
  } else if (aba === 'relatorios') {
    document.getElementById('tabRelatorios').classList.add('active');
    esconderTodasTelas();
    document.getElementById('viewAdminRelatorios').classList.remove('hidden');
    carregarPainelAdmin();
  } else if (aba === 'obras') {
    document.getElementById('tabObras').classList.add('active');
    esconderTodasTelas();
    document.getElementById('viewAdminObras').classList.remove('hidden');
    carregarPainelAdmin();
  } else if (aba === 'usuarios') {
    document.getElementById('tabUsuarios').classList.add('active');
    esconderTodasTelas();
    document.getElementById('viewAdminUsuarios').classList.remove('hidden');
    carregarPainelAdmin();
  }
}

async function carregarPainelAdmin() {
  if (!navigator.onLine) {
    alert('Conecte-se à internet para gerenciar obras, usuários e visualizar os PDFs.');
    return;
  }

  try {
    const url = `${API_URL}?action=admin_dados&login=${encodeURIComponent(usuarioAtual.login)}&senha=${encodeURIComponent(usuarioAtual.senhaCache)}`;
    const res = await fetch(url, { redirect: 'follow' });
    const data = await res.json();

    if (data.status !== 'ok') {
      alert(data.message || 'Erro ao carregar dados administrativos.');
      return;
    }

    cacheAdmin = {
      vistorias: data.vistorias || [],
      usuarios: data.usuarios || [],
      alojamentos: data.alojamentos || []
    };
    alojamentosBase = cacheAdmin.alojamentos;

    renderizarVistoriasAdmin();
    renderizarAlojamentosAdmin();
    renderizarUsuariosAdmin();
  } catch (e) {
    alert('Erro de comunicação ao buscar dados administrativos.');
  }
}

function renderizarVistoriasAdmin() {
  const container = document.getElementById('listaVistoriasAdmin');
  const termo = (document.getElementById('filtroVistoriasAdmin').value || '').toLowerCase();

  const filtradas = cacheAdmin.vistorias.filter(v =>
    String(v.Obra).toLowerCase().includes(termo) ||
    String(v.ID_Alojamento).toLowerCase().includes(termo) ||
    String(v.Responsavel_Inspecao).toLowerCase().includes(termo)
  );

  if (filtradas.length === 0) {
    container.innerHTML = '<p style="color:var(--muted); font-size:0.85rem;">Nenhuma vistoria encontrada.</p>';
    return;
  }

  container.innerHTML = filtradas.map(v => `
    <div class="list-row">
      <div class="list-row-info">
        <strong>${v.Obra} • ${v.ID_Alojamento}</strong><br/>
        <span>Inspetor: ${v.Responsavel_Inspecao}</span><br/>
        <span style="color:var(--muted); font-size:0.78rem;">${v.Data_Hora} • ${v.Municipio_UF || ''}</span>
      </div>
      <div>
        ${v.Link_PDF
          ? `<a href="${v.Link_PDF}" target="_blank" class="btn-success btn-sm">📄 Abrir PDF</a>`
          : `<button class="btn-warning btn-sm" onclick="gerarPdfSobDemanda('${v.ID_Vistoria}', this)">Gerar PDF</button>`
        }
      </div>
    </div>
  `).join('');
}

async function gerarPdfSobDemanda(idVistoria, btn) {
  btn.disabled = true;
  btn.textContent = 'Gerando...';
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'admin_gerar_pdf', idVistoria: idVistoria })
    });
    const json = await res.json();
    if (json.status === 'ok' && json.pdfUrl) {
      await carregarPainelAdmin();
      window.open(json.pdfUrl, '_blank');
    } else {
      alert('Erro ao gerar PDF: ' + (json.message || ''));
      btn.disabled = false;
      btn.textContent = 'Gerar PDF';
    }
  } catch (e) {
    alert('Falha na rede ao gerar PDF.');
    btn.disabled = false;
    btn.textContent = 'Gerar PDF';
  }
}

function renderizarAlojamentosAdmin() {
  const container = document.getElementById('listaAlojamentosAdmin');
  if (cacheAdmin.alojamentos.length === 0) {
    container.innerHTML = '<p style="color:var(--muted); font-size:0.85rem;">Nenhum alojamento cadastrado.</p>';
    return;
  }

  container.innerHTML = cacheAdmin.alojamentos.map(a => `
    <div class="list-row">
      <div class="list-row-info">
        <strong>${a.Obra}</strong> — ${a.ID_Alojamento}<br/>
        <span style="font-size:0.8rem;">${a.Endereco_Alojamento || a.Endereco || ''} (${a.Municipio_UF || ''})</span><br/>
        <span style="color:var(--muted); font-size:0.76rem;">Eng.: ${a.Engenheiro_Responsavel || '-'} • Cap.: ${a.Num_Alojados_Quartos || '-'}</span>
      </div>
    </div>
  `).join('');
}

async function salvarAlojamentoAdmin() {
  const dados = {
    Obra: document.getElementById('admObra').value.trim(),
    ID_Alojamento: document.getElementById('admIdAloj').value.trim().toUpperCase(),
    Endereco_Alojamento: document.getElementById('admEndereco').value.trim(),
    Municipio_UF: document.getElementById('admMunicipio').value.trim(),
    Engenheiro_Responsavel: document.getElementById('admEngenheiro').value.trim(),
    Num_Alojados_Quartos: document.getElementById('admCapacidade').value.trim()
  };

  if (!dados.Obra || !dados.ID_Alojamento || !dados.Endereco_Alojamento) {
    alert('Preencha pelo menos Obra, Código do Alojamento e Endereço.');
    return;
  }

  const btn = document.getElementById('btnSalvarAlojAdmin');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'admin_salvar_alojamento',
        adminLogin: usuarioAtual.login,
        adminSenha: usuarioAtual.senhaCache,
        dados: dados
      })
    });
    const json = await res.json();
    alert(json.message);
    if (json.status === 'ok') {
      ['admObra', 'admIdAloj', 'admEndereco', 'admMunicipio', 'admEngenheiro', 'admCapacidade'].forEach(id => document.getElementById(id).value = '');
      await carregarPainelAdmin();
    }
  } catch (e) {
    alert('Erro ao salvar obra/alojamento.');
  }

  btn.disabled = false;
  btn.textContent = '+ Salvar Obra / Alojamento';
}

function toggleVinculoAdmin() {
  const perfil = document.getElementById('admUserPerfil').value;
  document.getElementById('boxVinculoObra').style.display = (perfil === 'Administrador') ? 'none' : 'block';
}

function renderizarUsuariosAdmin() {
  // Popula select de Obras e Alojamentos disponíveis para vínculo
  const sel = document.getElementById('admUserVinculo');
  const obrasUnicas = [...new Set(cacheAdmin.alojamentos.map(a => a.Obra).filter(Boolean))];

  let optionsHTML = '<optgroup label="Por Obra Completa (Todos os alojamentos da obra)">';
  obrasUnicas.forEach(obra => {
    optionsHTML += `<option value="${obra}">🏗️ Obra: ${obra}</option>`;
  });
  optionsHTML += '</optgroup><optgroup label="Por Alojamento Específico">';
  cacheAdmin.alojamentos.forEach(a => {
    optionsHTML += `<option value="${a.ID_Alojamento}">🏠 Alojamento: ${a.ID_Alojamento} (${a.Obra})</option>`;
  });
  optionsHTML += '</optgroup>';
  sel.innerHTML = optionsHTML;

  // Lista usuários cadastrados
  const container = document.getElementById('listaUsuariosAdmin');
  container.innerHTML = cacheAdmin.usuarios.map(u => `
    <div class="list-row">
      <div class="list-row-info">
        <strong>${u.Login}</strong> (${u.Perfil})<br/>
        <span style="font-size:0.8rem;">Acesso liberado: <strong>${u.Vinculo}</strong></span>
      </div>
    </div>
  `).join('');
}

async function salvarUsuarioAdmin() {
  const login = document.getElementById('admUserLogin').value.trim().toLowerCase();
  const senha = document.getElementById('admUserSenha').value.trim();
  const perfil = document.getElementById('admUserPerfil').value;
  const vinculo = (perfil === 'Administrador') ? 'TODOS' : document.getElementById('admUserVinculo').value;

  if (!login) {
    alert('Informe o login do usuário.');
    return;
  }

  const btn = document.getElementById('btnSalvarUserAdmin');
  btn.disabled = true;
  btn.textContent = 'Salvando...';

  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'admin_salvar_usuario',
        adminLogin: usuarioAtual.login,
        adminSenha: usuarioAtual.senhaCache,
        dados: { Login: login, Senha: senha, Perfil: perfil, ObraOuAlojamento: vinculo }
      })
    });
    const json = await res.json();
    alert(json.message);
    if (json.status === 'ok') {
      document.getElementById('admUserLogin').value = '';
      document.getElementById('admUserSenha').value = '';
      await carregarPainelAdmin();
    }
  } catch (e) {
    alert('Erro ao salvar usuário.');
  }

  btn.disabled = false;
  btn.textContent = '+ Salvar Usuário e Permissão';
}

/* ================= CHECKLIST E SINCRONIZAÇÃO OFFLINE ================= */
function preencherCabecalhoAlojamento() {
  const idSel = document.getElementById('selectAlojamento').value;
  const aloj = alojamentosBase.find((a) => String(a.ID_Alojamento) === String(idSel));
  if (!aloj) return;

  document.getElementById('cabObra').value = aloj.Obra || '';
  document.getElementById('cabEndereco').value = aloj.Endereco_Alojamento || aloj.Endereco || '';
  document.getElementById('cabMunicipio').value = aloj.Municipio_UF || '';
  document.getElementById('cabEngenheiro').value = aloj.Engenheiro_Responsavel || '';
  document.getElementById('cabAlojados').value = aloj.Num_Alojados_Quartos || '';
}

function comprimirImagem(file, maxWidth = 1024, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function capturarFotoFrontal(event) {
  const file = event.target.files[0];
  if (!file) return;
  const base64 = await comprimirImagem(file);
  vistoriaAtual.Foto_Frontal_Externa = base64;

  const img = document.getElementById('previewFotoFrontal');
  img.src = base64;
  img.classList.remove('hidden');
}

function iniciarChecklist() {
  const idAloj = document.getElementById('selectAlojamento').value;
  const inspetor = document.getElementById('cabInspetor').value.trim();

  if (!idAloj) { alert('Selecione o alojamento antes de iniciar.'); return; }
  if (!inspetor) { alert('Informe o nome do responsável pela inspeção.'); return; }
  if (!vistoriaAtual.Foto_Frontal_Externa) {
    alert('TRAVA DE SEGURANÇA: Tire a Foto Frontal Externa do alojamento antes de iniciar o checklist.');
    return;
  }

  const agora = new Date();
  const dataFormatada = agora.toLocaleDateString('pt-BR') + ' ' + agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  vistoriaAtual = {
    ...vistoriaAtual,
    Obra: document.getElementById('cabObra').value,
    ID_Alojamento: idAloj,
    Endereco_Alojamento: document.getElementById('cabEndereco').value,
    Municipio_UF: document.getElementById('cabMunicipio').value,
    Responsavel_Inspecao: inspetor,
    Data_Hora: dataFormatada,
    Engenheiro_Responsavel: document.getElementById('cabEngenheiro').value,
    Num_Alojados_Quartos: document.getElementById('cabAlojados').value,
    Status_Vistoria: 'Concluída'
  };

  if (Object.keys(respostasAtuais).length === 0) {
    itensBase.forEach((item) => {
      respostasAtuais[item.Item_Num] = {
        ID_Resposta: `${vistoriaAtual.ID_Vistoria}-${item.Item_Num}`,
        ID_Vistoria: vistoriaAtual.ID_Vistoria,
        Item_Num: item.Item_Num,
        Ambiente_Tema: item.Ambiente_Tema || '',
        Item_Verificacao: item.Item_Verificacao || '',
        Criterio_Objetivo: item.Criterio_Objetivo || '',
        Base_Legal: item.Base_Legal || '',
        Resultado: '',
        Foto_Evidencia: '',
        Observacao_NC: '',
        Acao_Imediata: '',
        Responsavel_Correcao: '',
        Prazo: ''
      };
    });
  }

  const temas = [...new Set(itensBase.map((i) => i.Ambiente_Tema).filter(Boolean))];
  const selTema = document.getElementById('filtroTema');
  selTema.innerHTML = `
    <option value="TODOS">Todos os Itens (${itensBase.length})</option>
    <option value="PENDENTES">⏳ Apenas Pendentes</option>
    <option value="NC">❌ Apenas Não Conformidades (NC)</option>
  `;
  temas.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = 'TEMA:' + t;
    opt.textContent = t;
    selTema.appendChild(opt);
  });

  esconderTodasTelas();
  document.getElementById('viewChecklist').classList.remove('hidden');
  renderizarItens();
  window.scrollTo(0, 0);
}

function voltarCabecalho() {
  esconderTodasTelas();
  document.getElementById('viewHome').classList.remove('hidden');
}

function renderizarItens() {
  const container = document.getElementById('listaItensContainer');
  const filtro = document.getElementById('filtroTema').value;
  container.innerHTML = '';

  let respondidos = 0;
  let totalNC = 0;

  itensBase.forEach((item) => {
    const resp = respostasAtuais[item.Item_Num];
    if (resp.Resultado) respondidos++;
    if (resp.Resultado === 'NC') totalNC++;

    if (filtro === 'PENDENTES' && resp.Resultado !== '') return;
    if (filtro === 'NC' && resp.Resultado !== 'NC') return;
    if (filtro.startsWith('TEMA:') && item.Ambiente_Tema !== filtro.replace('TEMA:', '')) return;

    const div = document.createElement('div');
    div.className = `card item-card ${resp.Resultado ? 'status-' + resp.Resultado : ''}`;

    let legendaHTML = '';
    if (resp.Resultado === 'C') {
      legendaHTML = `<div class="legenda-box legenda-C">✅ Em Conformidade (Item atendido integralmente)</div>`;
    } else if (resp.Resultado === 'NC') {
      legendaHTML = `<div class="legenda-box legenda-NC">❌ Não Conformidade (Obrigatório anexar foto e detalhar)</div>`;
    } else if (resp.Resultado === 'NA') {
      legendaHTML = `<div class="legenda-box legenda-NA">➖ Não se Aplica (Item inexistente ou não aplicável ao local)</div>`;
    }

    const ncPanelHTML = resp.Resultado === 'NC' ? `
      <div class="nc-panel">
        <label style="color:var(--danger);">📷 Foto de Evidência da NC (Obrigatória) *</label>
        <input type="file" accept="image/*" capture="environment" onchange="capturarFotoNC(event, '${item.Item_Num}')" />
        ${resp.Foto_Evidencia ? `<img src="${resp.Foto_Evidencia}" class="photo-preview" />` : ''}

        <label style="color:var(--danger); margin-top:8px;">Descrição da Não Conformidade *</label>
        <textarea rows="2" placeholder="Descreva o problema encontrado..." onchange="atualizarCampoNC('${item.Item_Num}', 'Observacao_NC', this.value)">${resp.Observacao_NC}</textarea>

        <label>Ação Imediata</label>
        <input type="text" placeholder="Ex: Substituição imediata / Isolamento" value="${resp.Acao_Imediata}" onchange="atualizarCampoNC('${item.Item_Num}', 'Acao_Imediata', this.value)" />

        <label>Responsável pela Correção</label>
        <input type="text" placeholder="Nome do encarregado / setor" value="${resp.Responsavel_Correcao}" onchange="atualizarCampoNC('${item.Item_Num}', 'Responsavel_Correcao', this.value)" />

        <label>Prazo</label>
        <input type="date" value="${resp.Prazo}" onchange="atualizarCampoNC('${item.Item_Num}', 'Prazo', this.value)" />
      </div>
    ` : '';

    div.innerHTML = `
      <div class="item-meta">Item ${item.Item_Num} • ${item.Ambiente_Tema || ''}</div>
      <div class="item-title">${item.Item_Verificacao || ''}</div>
      <div class="item-criterio">${item.Criterio_Objetivo || ''}</div>
      ${item.Base_Legal ? `<div class="legal-box"><strong>Base Legal:</strong> ${item.Base_Legal}</div>` : ''}

      <div class="btn-group">
        <button type="button" class="choice-btn ${resp.Resultado === 'C' ? 'active-C' : ''}" onclick="selecionarResultado('${item.Item_Num}', 'C')">C</button>
        <button type="button" class="choice-btn ${resp.Resultado === 'NC' ? 'active-NC' : ''}" onclick="selecionarResultado('${item.Item_Num}', 'NC')">NC</button>
        <button type="button" class="choice-btn ${resp.Resultado === 'NA' ? 'active-NA' : ''}" onclick="selecionarResultado('${item.Item_Num}', 'NA')">NA</button>
      </div>
      ${legendaHTML}
      ${ncPanelHTML}
    `;

    container.appendChild(div);
  });

  const total = itensBase.length || 93;
  const pct = Math.round((respondidos / total) * 100);
  document.getElementById('txtProgresso').textContent = `Respondidos: ${respondidos} / ${total} (${pct}%)`;
  document.getElementById('txtResumoNC').textContent = `NC: ${totalNC}`;
  document.getElementById('progressBar').style.width = pct + '%';
}

function selecionarResultado(itemNum, valor) {
  respostasAtuais[itemNum].Resultado = valor;
  renderizarItens();
}

function atualizarCampoNC(itemNum, campo, valor) {
  respostasAtuais[itemNum][campo] = valor;
}

async function capturarFotoNC(event, itemNum) {
  const file = event.target.files[0];
  if (!file) return;
  const base64 = await comprimirImagem(file);
  respostasAtuais[itemNum].Foto_Evidencia = base64;
  renderizarItens();
}

async function finalizarVistoria() {
  const listaRespostas = Object.values(respostasAtuais);

  const naoRespondidos = listaRespostas.filter((r) => !r.Resultado);
  if (naoRespondidos.length > 0) {
    alert(`Ainda faltam ${naoRespondidos.length} itens sem resposta (C, NC ou NA).`);
    return;
  }

  const ncSemFotoOuDesc = listaRespostas.filter(
    (r) => r.Resultado === 'NC' && (!r.Foto_Evidencia || !r.Observacao_NC.trim())
  );
  if (ncSemFotoOuDesc.length > 0) {
    const nums = ncSemFotoOuDesc.map((i) => i.Item_Num).join(', ');
    alert(`BLOQUEIO DE EVIDÊNCIA: Os itens NC [${nums}] precisam ter Foto de Evidência e Descrição preenchidas antes de concluir.`);
    return;
  }

  const assinatura = document.getElementById('cabAssinatura').value.trim();
  if (!assinatura) {
    alert('Preencha o campo de Assinatura / Confirmação do Vistoriador antes de concluir.');
    return;
  }

  vistoriaAtual.Assinatura_Responsavel = assinatura;

  const pacoteVistoria = {
    id: vistoriaAtual.ID_Vistoria,
    action: 'sincronizar_vistoria',
    vistoria: vistoriaAtual,
    respostas: listaRespostas
  };

  await salvarStore('fila_envio', pacoteVistoria);
  respostasAtuais = {};
  document.getElementById('cabAssinatura').value = '';

  alert('Vistoria salva com sucesso! Sincronizando e gerando o PDF...');
  abrirTelaHome();
  await atualizarBadgeFila();

  if (navigator.onLine) {
    await sincronizarFila(false);
  }
}

async function atualizarBadgeFila() {
  const fila = await listarFilaEnvio();
  const card = document.getElementById('cardFilaOffline');
  const span = document.getElementById('qtdPendentes');

  if (fila.length > 0) {
    span.textContent = fila.length;
    card.classList.remove('hidden');
  } else {
    card.classList.add('hidden');
  }
}

async function sincronizarFila(silencioso = false) {
  if (!navigator.onLine) {
    if (!silencioso) alert('Aparelho sem internet no momento. A vistoria continua segura no celular.');
    return;
  }

  const fila = await listarFilaEnvio();
  if (fila.length === 0) return;

  const btn = document.getElementById('btnSincronizarFila');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando e gerando PDF...'; }

  for (const item of fila) {
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(item)
      });
      const json = await res.json();

      if (json.status === 'ok') {
        await removerDaFila(item.id);
      } else if (!silencioso) {
        alert('Aviso do servidor: ' + (json.message || 'Erro ao gravar'));
      }
    } catch (err) {
      if (!silencioso) alert('Falha na rede durante o envio. Tentaremos novamente assim que estabilizar.');
      break;
    }
  }

  if (btn) { btn.disabled = false; btn.textContent = 'Sincronizar Agora'; }
  await atualizarBadgeFila();
  if (!silencioso && (await listarFilaEnvio()).length === 0) {
    alert('✅ Vistoria sincronizada e Relatório PDF gerado com sucesso!');
  }
}