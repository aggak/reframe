(() => {
  if (globalThis.StreamCropCore) return;

  const ROOT_ID = "__stream_crop_root";
  const PROFILE_KEY_PREFIX = "__stream_crop_profile:";
  const VIEW_HINT_SEEN_KEY = "__stream_crop_view_hint_seen";
  // Retained only so Delete all data also removes the legacy tutorial flag.
  const ONBOARDING_COMPLETE_KEY = "__stream_crop_onboarding_complete";
  // Global preference is independent of channel video profiles.
  const CHANNEL_POINTS_AUTO_CLAIM_KEY = "__stream_crop_channel_points_auto_claim";
  // Legacy channel preferences remain recognized only for owned-data cleanup.
  const CHANNEL_POINTS_KEY_PREFIX = "__stream_crop_channel_points:";
  const PROFILE_STORE_VERSION = 3;
  const DEFAULT_PROFILE_ID = "default";
  // Cycling order of the thumbnail placement, starting at the default corner.
  const THUMBNAIL_CORNERS = Object.freeze(["bottom-right", "bottom-left", "top-left", "top-right"]);
  const DEFAULT_THUMBNAIL_CORNER = THUMBNAIL_CORNERS[0];
  const DEFAULT_SECONDARY_THUMBNAIL_CORNER = "bottom-left";
  const THUMBNAIL_SIZES = Object.freeze(["small", "medium", "large"]);
  const DEFAULT_THUMBNAIL_SIZE = THUMBNAIL_SIZES[0];
  const THUMBNAIL_DIMENSIONS = Object.freeze({
    small: Object.freeze({ scale: 0.28, max: 300, minWidth: 120, minHeight: 68 }),
    medium: Object.freeze({ scale: 0.4, max: 440, minWidth: 160, minHeight: 90 }),
    large: Object.freeze({ scale: 0.52, max: 580, minWidth: 200, minHeight: 112 })
  });
  const MAX_PROFILES_PER_CHANNEL = 3;
  const MAX_PROFILE_NAME_LENGTH = 32;
  // Identifiers were renamed once; whatever the old namespace holds is still owned data.
  const LEGACY_KEY_PREFIX = "__twitch_facecam_";
  const LEGACY_PROFILE_KEY_PREFIX = `${LEGACY_KEY_PREFIX}profile:`;
  const LEGACY_CHANNEL_POINTS_AUTO_CLAIM_KEY = `${LEGACY_KEY_PREFIX}channel_points_auto_claim`;
  const RESERVED_TWITCH_PATHS = new Set([
    "browse", "clip", "collections", "communities", "community", "creatorcamp",
    "dashboard", "directory", "downloads", "drops", "event", "following",
    "friends", "inventory", "jobs", "messages", "p", "prime", "products",
    "search", "settings", "subscriptions", "team", "teams", "turbo", "u",
    "videos", "wallet"
  ]);

  const PT_BR_MESSAGES = {
    "Manage": "Gerenciar",
    "Manage profiles": "Gerenciar perfis",
    "Open Reframe to manage profiles.": "Abra o Reframe para gerenciar os perfis.",
    "Reframe": "Reframe",
    "Preview frame": "Ver prévia",
    "Adjust crop": "Ajustar recorte",
    "Frame preview": "Prévia do enquadramento",
    "Check the frame before saving.": "Confira o enquadramento antes de salvar.",
    "Automatic collection is on for all channels.": "Coleta automática ativada em todos os canais.",
    "Automatic collection is off for all channels.": "Coleta automática desativada em todos os canais.",
    "Open a Twitch stream and wait for the video to load.": "Abra uma transmissão da Twitch e aguarde o vídeo carregar.",
    "Waiting for the Twitch video to load…": "Aguardando o vídeo da Twitch carregar…",
    "Start the Twitch stream before opening Reframe.": "Inicie a transmissão da Twitch para abrir o Reframe.",
    "Reload the page to try loading your saved profiles again.": "Recarregue a página para tentar carregar os perfis novamente.",
    "Enlarged region of the Twitch stream": "Região ampliada da transmissão da Twitch",
    "Select a stream region to enlarge": "Selecione uma região da transmissão para ampliar",
    "Frame selection actions": "Ações de seleção do enquadramento",
    "Cancel": "Cancelar",
    "Apply area": "Aplicar área",
    "Adjust selection": "Ajustar seleção",
    "Use the entire window": "Usar toda a janela",
    "Display": "Exibição",
    "The enlarged view fills the page, covering chat.": "A ampliação ocupa toda a área da página, cobrindo o chat.",
    "Adjust the selection, zoom and fill while viewing the result.": "Ajuste a seleção, o zoom e o preenchimento enquanto vê o resultado.",
    "Press Control or Command + Z to undo, or Control or Command + Shift + Z to redo. Press Control or Command + Enter to save, or Escape to cancel.": "Pressione Control ou Command + Z para desfazer ou Control ou Command + Shift + Z para refazer. Pressione Control ou Command + Enter para salvar ou Escape para cancelar.",
    "Drag on the video or press Enter to select an area.": "Arraste no vídeo ou pressione Enter para selecionar.",
    "Video selection area": "Área de seleção do vídeo",
    "Profiles and preferences are saved on this device.": "Perfis e preferências são salvos neste dispositivo.",
    "Release to select.": "Solte para selecionar.",
    "Area selected": "Área selecionada",
    "Drag the crop to move it or an edge to resize it.": "Arraste o recorte para mover ou uma borda para ajustar.",
    "Draw outside the crop or use Redraw to start over.": "Desenhe fora do recorte ou use Redesenhar para recomeçar.",
    "Frame": "Enquadramento",
    "Position {x}%, {y}% · {width} × {height} px": "Posição {x}%, {y}% · {width} × {height} px",
    "Preview the crop at the thumbnail’s display size.": "Confira o recorte no tamanho real da miniatura.",
    "Crop of {width} by {height} pixels, {x} percent from the left and {y} percent from the top.": "Recorte de {width} por {height} pixels, a {x} por cento da esquerda e {y} por cento do topo.",
    "Adjust the {edge} crop edge": "Ajustar a borda {edge} do recorte",
    "top left": "superior esquerda",
    "top": "superior",
    "top right": "superior direita",
    "right": "direita",
    "bottom right": "inferior direita",
    "bottom": "inferior",
    "bottom left": "inferior esquerda",
    "left": "esquerda",
    "Extension controls": "Controles da extensão",
    "Crop adjustment handles": "Alças de ajuste do recorte",
    "Profile": "Perfil",
    "Controls": "Controles",
    "Profiles": "Perfis",
    "Manage": "Gerenciar",
    "Selected profile": "Perfil selecionado",
    "Back": "Voltar",
    "Back to menu": "Voltar ao menu",
    "Menu": "Menu",
    "Open automatically": "Abrir automaticamente",
    "Stream": "Transmissão",
    "Volume": "Volume",
    "Drag the selected area to move the crop and the edge handles to resize it. Use the arrow keys on the focused control for small adjustments. Press Control or Command + Z to undo, or Control or Command + Shift + Z to redo. Press Control or Command + Enter to save, or Escape to cancel.": "Arraste a área selecionada para mover o recorte e as alças das bordas para redimensioná-lo. Use as setas no controle em foco para pequenos ajustes. Pressione Control ou Command + Z para desfazer ou Control ou Command + Shift + Z para refazer. Pressione Control ou Command + Enter para salvar ou Escape para cancelar.",
    "Zoom": "Zoom",
    "Zoom out": "Diminuir zoom",
    "Reset zoom": "Redefinir zoom",
    "Reset zoom from {percent}% to 100%.": "Redefinir o zoom de {percent}% para 100%.",
    "Zoom in": "Aumentar zoom",
    "Return to video": "Voltar ao vídeo",
    "Fill mode": "Preenchimento",
    "Entire crop": "Recorte inteiro",
    "Fill area": "Preencher a área",
    "Click the video to watch the full stream.": "Clique no vídeo para ver a transmissão inteira.",
    "Press Enter to watch the full stream.": "Pressione Enter para ver a transmissão inteira.",
    "Tap the video to watch the full stream.": "Toque no vídeo para ver a transmissão inteira.",
    "Return to crop": "Voltar ao recorte",
    "Redraw": "Redesenhar",
    "Close": "Fechar",
    "Close enlarged view": "Fechar ampliação",
    "Each profile has a name and frame for this channel.": "Cada perfil tem um nome e um enquadramento para este canal.",
    "{total} of {count}": "{total} de {count}",
    "Name": "Nome",
    "New profile": "Novo perfil",
    "Name the profile before choosing its crop.": "Dê um nome ao perfil antes de escolher o recorte.",
    "Create": "Criar",
    "Edit frame": "Editar enquadramento",
    "Editing {name}": "Editando {name}",
    "Crop preview": "Prévia do recorte",
    "Select an area to preview the crop.": "Selecione uma área para ver a prévia do recorte.",
    "Redo": "Refazer",
    "Fit inside": "Ajustar à área",
    "Arrows move 1 px. Shift + arrows resize. Control or Command moves 10 px.": "As setas movem 1 px. Shift + setas redimensionam. Control ou Command move 10 px.",
    "Unsaved changes": "Alterações não salvas",
    "Saving…": "Salvando…",
    "Save": "Salvar",
    "Could not save the profile changes.": "Não foi possível salvar as alterações do perfil.",
    "Could not save the automatic start setting.": "Não foi possível salvar a abertura automática.",
    "Could not save the frame.": "Não foi possível salvar o enquadramento.",
    "Change undone": "Alteração desfeita",
    "Change redone": "Alteração refeita",
    "Play": "Reproduzir",
    "Pause": "Pausar",
    "Play stream": "Reproduzir transmissão",
    "Pause stream": "Pausar transmissão",
    "Unmute": "Ativar som",
    "Mute": "Silenciar",
    "Unmute stream": "Ativar som da transmissão",
    "Mute stream": "Silenciar transmissão",
    "{percent} percent, muted": "{percent} por cento, sem som",
    "{percent} percent": "{percent} por cento",
    "Muted": "Sem som",
    "The stream could not be played": "Não foi possível reproduzir a transmissão",
    "Close {name} menu": "Fechar menu: {name}",
    "Open {name} menu": "Abrir menu: {name}",
    "A channel can have up to {count} profiles.": "Um canal pode ter até {count} perfis.",
    "Profile selected": "Perfil selecionado",
    "Profile {name} selected": "Perfil {name} selecionado",
    "Applying profile…": "Aplicando perfil…",
    "Saving profile…": "Salvando perfil…",
    "Enter a profile name.": "Digite um nome para o perfil.",
    "That profile name is already in use.": "Esse nome de perfil já está em uso.",
    "Profile renamed": "Perfil renomeado",
    "Profile name unchanged": "Nome do perfil não alterado",
    "Profile deleted": "Perfil excluído",
    "Extension settings": "Configurações da extensão",
    "Settings": "Configurações",
    "Channel Points bonuses": "Bônus dos Pontos do Canal",
    "Loading setting…": "Carregando configuração…",
    "Collection is on.": "Coleta ativada.",
    "Collection is off.": "Coleta desativada.",
    "Could not load this setting.": "Não foi possível carregar esta configuração.",
    "Could not save this setting.": "Não foi possível salvar esta configuração.",
    "Local data": "Dados locais",
    "Checking saved data…": "Verificando os dados salvos…",
    "No saved data.": "Nenhum dado salvo.",
    "Saved preferences": "Preferências salvas",
    "Try again": "Tentar novamente",
    "Profiles for 1 channel": "Perfis de 1 canal",
    "Profiles for {count} channels": "Perfis de {count} canais",
    "Could not load the saved data.": "Não foi possível carregar os dados salvos.",
    "Deletes all profiles and preferences saved on this device.": "Exclui todos os perfis e preferências salvos neste dispositivo.",
    "Delete data": "Excluir dados",
    "Delete all data": "Excluir todos os dados",
    "Confirm deletion": "Confirmar exclusão",
    "Permanently deletes all profiles and preferences.": "Exclui permanentemente todos os perfis e preferências.",
    "Deleting…": "Excluindo…",
    "Extension data deleted": "Dados da extensão excluídos",
    "Could not delete the saved data.": "Não foi possível excluir os dados salvos.",
    "Editing": "Editando",
    "Save": "Salvar",
    "Frame saved": "Enquadramento salvo",
    "Changes discarded": "Alterações descartadas",
    "Select frame": "Selecionar enquadramento",
    "Select an area of the stream to enlarge.": "Selecione uma área da transmissão para ampliar.",
    "Open menu:": "Abrir menu:",
    "Default menu shortcut:": "Atalho padrão do menu:",
    "Menu shortcut: Not assigned": "Atalho do menu: não atribuído",
    "Default": "Padrão",
    "Profile {number}": "Perfil {number}",
    "Source and selected crop": "Fonte e recorte selecionado",
    "Result preview": "Prévia do resultado",
    "Original stream video": "Vídeo original da transmissão",
    "Selected area": "Área selecionada",
    "Select another area": "Selecionar outra área",
    "Drag the selected area to move it and use the handles to resize.": "Arraste a área selecionada para mover e use as alças para redimensionar.",
    "Shows the entire selected crop.": "Mostra todo o recorte selecionado.",
    "Fills the viewing area and may crop the edges.": "Preenche a área de exibição e pode cortar as bordas.",
    "Delete profile": "Excluir perfil",
    "Delete all data?": "Excluir todos os dados?",
    "Undo": "Desfazer",
    "Dismiss": "Dispensar",
    "Profile restored": "Perfil restaurado",
    "Could not restore the profile.": "Não foi possível restaurar o perfil.",
    "At least one profile is required.": "É necessário manter pelo menos um perfil.",
    "Name the profile to continue.": "Dê um nome ao perfil para continuar.",
    "Opening Reframe": "Abrindo o Reframe",
    "Opening the menu over the video.": "Abrindo o menu sobre o vídeo.",
    "Open a Twitch stream": "Abra uma transmissão da Twitch",
    "Reframe works on live Twitch channels.": "O Reframe funciona em canais ao vivo da Twitch.",
    "Open Twitch": "Abrir a Twitch",
    "Open a live channel": "Abra um canal ao vivo",
    "Reframe only works on live streams.": "O Reframe só funciona em transmissões ao vivo.",
    "Could not start on this tab": "Não foi possível iniciar nesta aba",
    "Reload the page and try again.": "Recarregue a página e tente novamente.",
    "Reload page": "Recarregar a página",
    "Open the extension on a stream to manage its profiles.": "Abra a extensão em uma transmissão para gerenciar os perfis.",
    "This channel has no saved profile yet.": "Este canal ainda não tem perfil salvo.",
    "Could not update the profiles.": "Não foi possível atualizar os perfis.",
    "Finish the frame selection to manage profiles.": "Conclua a seleção do enquadramento para gerenciar os perfis.",
    "{percent}% · muted": "{percent}% · sem som",
    "Thumbnails": "Miniaturas",
    "Thumbnail A": "Miniatura A",
    "Thumbnail B": "Miniatura B",
    "Show thumbnail {letter}": "Mostrar a miniatura {letter}",
    "You can hide a thumbnail without losing its settings.": "Você pode ocultar uma miniatura sem perder os ajustes.",
    "Move thumbnail {letter} from the {corner} to the {next}.": "Mover a miniatura {letter} do {corner} para o {next}.",
    "Change the size of thumbnail {letter} from {size} to {next}.": "Alterar o tamanho da miniatura {letter} de {size} para {next}.",
    "Small · {corner}": "Pequena · {corner}",
    "Medium · {corner}": "Média · {corner}",
    "Large · {corner}": "Grande · {corner}",
    "Watch the full stream": "Ver a transmissão inteira",
    "{thumbnail}: watch the full stream": "{thumbnail}: ver a transmissão inteira",
    "Crop thumbnail A": "Recortar miniatura A",
    "Remove the crop from thumbnail A": "Remover o recorte da miniatura A",
    "Thumbnail A preview": "Prévia da miniatura A",
    "Thumbnail A saved": "Miniatura A salva",
    "Could not save thumbnail A.": "Não foi possível salvar a miniatura A.",
    "Crop thumbnail B": "Recortar miniatura B",
    "Remove the crop from thumbnail B": "Remover o recorte da miniatura B",
    "Thumbnail B preview": "Prévia da miniatura B",
    "Thumbnail B saved": "Miniatura B salva",
    "Could not save thumbnail B.": "Não foi possível salvar a miniatura B.",
    "small": "pequeno",
    "medium": "médio",
    "large": "grande",
    "bottom right corner": "canto inferior direito",
    "bottom left corner": "canto inferior esquerdo",
    "top left corner": "canto superior esquerdo",
    "top right corner": "canto superior direito",
    "Twitch audio controls are temporarily unavailable.": "Os controles de áudio da Twitch estão indisponíveis no momento.",
    "Waiting for the Twitch video to reconnect…": "Aguardando a reconexão do vídeo da Twitch…",
    "Reopen Reframe to load the profiles changed in another tab.": "Reabra o Reframe para carregar os perfis alterados em outra aba.",
    "Keyboard shortcut": "Atalho de teclado",
    "Shortcut {number}": "Atalho {number}",
    "Checking shortcut…": "Verificando atalho…",
    "Shortcut unavailable": "Atalho indisponível",
    "Not assigned": "Não configurado",
    "Change shortcut {number} ({shortcut}) in Chrome.": "Alterar o atalho {number} ({shortcut}) no Chrome.",
    "No profile on this channel uses shortcut {number}.": "Nenhum perfil deste canal usa o atalho {number}.",
    "Finish the current task before switching profiles.": "Conclua a tarefa atual antes de trocar de perfil.",
    "Could not open Chrome shortcut settings.": "Não foi possível abrir as configurações de atalhos do Chrome.",
    "Profiles for 1 channel on this device will be permanently deleted.": "Os perfis de 1 canal neste dispositivo serão excluídos permanentemente.",
    "Profiles for {count} channels on this device will be permanently deleted.": "Os perfis de {count} canais neste dispositivo serão excluídos permanentemente.",
    "Expand to window": "Expandir para a janela",
    "Ad break: showing the full stream": "Intervalo comercial: mostrando a transmissão inteira",
  };
  const MESSAGE_CATALOGS = Object.freeze({ "pt-BR": Object.freeze(PT_BR_MESSAGES) });

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function resolveUILanguage(language = "") {
    return /^pt(?:-|_|$)/i.test(String(language)) ? "pt-BR" : "en";
  }

  function createTranslator(language = "en") {
    const catalog = MESSAGE_CATALOGS[resolveUILanguage(language)];
    return (message, replacements = {}) => {
      const template = catalog?.[message] ?? message;
      return template.replace(/\{(\w+)\}/g, (match, token) => (
        Object.hasOwn(replacements, token) ? String(replacements[token]) : match
      ));
    };
  }

  function getChannelProfileKey(pathname = "") {
    const channel = String(pathname).split("/").filter(Boolean)[0]?.toLowerCase();
    if (!channel || RESERVED_TWITCH_PATHS.has(channel) || !/^[a-z0-9_]+$/.test(channel)) {
      return null;
    }
    return `${PROFILE_KEY_PREFIX}${channel}`;
  }

  function getPointsChannelFromUrl(value) {
    try {
      const url = new URL(value);
      if (url.origin !== "https://www.twitch.tv"
        || !/^\/[a-zA-Z0-9_]{1,25}\/?$/.test(url.pathname)
        || !getChannelProfileKey(url.pathname)) return null;
      return url.pathname.split("/")[1].toLowerCase();
    } catch {
      return null;
    }
  }

  // Pair each registration with its cleanup so modes cannot leave listeners behind.
  function createEventScope() {
    const cleanups = [];
    return {
      listen(target, type, listener, options = false) {
        if (!target) return;
        target.addEventListener(type, listener, options);
        cleanups.push(() => target.removeEventListener(type, listener, options));
      },
      clear() {
        for (const cleanup of cleanups.splice(0)) cleanup();
      }
    };
  }

  function normalizeCrop(crop) {
    if (!crop || ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite)) return null;
    if (crop.width <= 0 || crop.height <= 0) return null;

    const width = clamp(crop.width, 0.01, 1);
    const height = clamp(crop.height, 0.01, 1);
    return {
      x: clamp(crop.x, 0, 1 - width),
      y: clamp(crop.y, 0, 1 - height),
      width,
      height
    };
  }

  function resizeSelectionCrop(crop, direction, deltaX, deltaY) {
    const current = normalizeCrop(crop);
    if (!current || !["n", "ne", "e", "se", "s", "sw", "w", "nw"].includes(direction)
      || ![deltaX, deltaY].every(Number.isFinite)) return current;
    // Each dragged edge stops at its opposite edge; crossing never flips the crop.
    let left = current.x;
    let top = current.y;
    let right = current.x + current.width;
    let bottom = current.y + current.height;
    if (direction.includes("w")) left = clamp(left + deltaX, 0, right - 0.01);
    if (direction.includes("e")) right = clamp(right + deltaX, left + 0.01, 1);
    if (direction.includes("n")) top = clamp(top + deltaY, 0, bottom - 0.01);
    if (direction.includes("s")) bottom = clamp(bottom + deltaY, top + 0.01, 1);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  // Profiles saved before the corner existed read as the default without migration.
  function normalizeThumbnailCorner(corner, fallback = DEFAULT_THUMBNAIL_CORNER) {
    return THUMBNAIL_CORNERS.includes(corner) ? corner : fallback;
  }

  function getNextThumbnailCorner(corner) {
    const index = THUMBNAIL_CORNERS.indexOf(normalizeThumbnailCorner(corner));
    return THUMBNAIL_CORNERS[(index + 1) % THUMBNAIL_CORNERS.length];
  }

  function normalizeThumbnailSize(size) {
    return THUMBNAIL_SIZES.includes(size) ? size : DEFAULT_THUMBNAIL_SIZE;
  }

  function getNextThumbnailSize(size) {
    const index = THUMBNAIL_SIZES.indexOf(normalizeThumbnailSize(size));
    return THUMBNAIL_SIZES[(index + 1) % THUMBNAIL_SIZES.length];
  }

  function getThumbnailDimensions(size, aspect, availableWidth, availableHeight) {
    const preset = THUMBNAIL_DIMENSIONS[normalizeThumbnailSize(size)];
    const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const maxWidth = Math.max(0, Math.min(preset.max, availableWidth));
    const maxHeight = Math.max(0, Math.min(preset.max, availableHeight));
    const preferredWidth = Math.min(availableWidth * preset.scale,
      availableHeight * (preset.scale + 0.02) * ratio);
    // Readability floors yield to the available space without stretching the crop.
    const width = Math.min(maxWidth, maxHeight * ratio,
      Math.max(preferredWidth, preset.minWidth, preset.minHeight * ratio));
    return { width, height: width / ratio };
  }

  function getThumbnailLayout(thumbnails, { width, height, topRightInset = 12 },
    { anchor = 0, anchorCorner, skipCorner } = {}) {
    const layout = [null, null];
    if (!(width > 0 && height > 0)) return layout;
    const margin = Math.min(12, width / 4, height / 4);
    const gap = Math.min(8, width / 8, height / 8);
    const top = corner => corner === "top-right"
      ? clamp(topRightInset, margin, height - margin * 2) : margin;
    const dimensions = (index, corner) => ({ corner, ...getThumbnailDimensions(
      thumbnails[index].size, thumbnails[index].aspect, width - margin * 2, height - top(corner) - margin
    ) });
    const place = (item, scale = 1) => {
      const w = item.width * scale, h = item.height * scale;
      return { corner: item.corner, width: w, height: h,
        x: item.corner.endsWith("right") ? width - margin - w : margin,
        y: item.corner.startsWith("bottom") ? height - margin - h : top(item.corner) };
    };
    if (!thumbnails[anchor]?.enabled) anchor = 1 - anchor;
    if (!thumbnails[anchor]?.enabled) return layout;
    const other = 1 - anchor;
    const fixed = dimensions(anchor, normalizeThumbnailCorner(anchorCorner ?? thumbnails[anchor].corner));
    layout[anchor] = place(fixed);
    if (!thumbnails[other]?.enabled) return layout;

    // Try every free corner at the requested size before shrinking either image.
    let corner = normalizeThumbnailCorner(thumbnails[other].corner);
    let best = null;
    for (let i = 0; i < THUMBNAIL_CORNERS.length; i++, corner = getNextThumbnailCorner(corner)) {
      if (corner === fixed.corner || corner === skipCorner) continue;
      const candidate = dimensions(other, corner);
      const horizontal = corner.endsWith("right") !== fixed.corner.endsWith("right")
        ? (width - margin * 2 - gap) / (fixed.width + candidate.width) : 0;
      const vertical = corner.startsWith("top") !== fixed.corner.startsWith("top")
        ? (height - margin - top(corner.startsWith("top") ? corner : fixed.corner) - gap)
          / (fixed.height + candidate.height) : 0;
      // Separation along either axis is enough, including diagonally opposite corners.
      const scale = clamp(Math.max(horizontal, vertical), 0, 1);
      if (!best || scale > best.scale) best = { candidate, scale };
      if (scale === 1) break;
    }
    layout[anchor] = place(fixed, best.scale);
    layout[other] = place(best.candidate, best.scale);
    return layout;
  }

  function normalizeProfile(profile) {
    const crop = normalizeCrop(profile?.crop);
    if (!crop) return null;
    return {
      crop,
      zoom: Number.isFinite(profile.zoom) ? clamp(profile.zoom, 0.5, 8) : 1,
      viewMode: ["player", "fullscreen"].includes(profile.viewMode) ? profile.viewMode : "player",
      fitMode: ["contain", "cover"].includes(profile.fitMode) ? profile.fitMode : "contain",
      secondaryThumbnail: {
        enabled: profile.secondaryThumbnail?.enabled === true,
        crop: normalizeCrop(profile.secondaryThumbnail?.crop),
        corner: normalizeThumbnailCorner(profile.secondaryThumbnail?.corner, DEFAULT_SECONDARY_THUMBNAIL_CORNER),
        size: normalizeThumbnailSize(profile.secondaryThumbnail?.size)
      },
      ...(profile.thumbnail && typeof profile.thumbnail === "object" ? {
        thumbnail: {
          enabled: profile.thumbnail.enabled === true,
          crop: normalizeCrop(profile.thumbnail.crop),
          corner: normalizeThumbnailCorner(profile.thumbnail.corner),
          size: normalizeThumbnailSize(profile.thumbnail.size)
        }
      } : {})
    };
  }

  function updateProfileThumbnailCrop(profile, target, crop) {
    if (!["thumbnail", "secondaryThumbnail"].includes(target) || !normalizeCrop(crop)) return null;
    const normalized = normalizeProfile(profile);
    if (!normalized) return null;
    return normalizeProfile({ ...normalized,
      [target]: { ...normalized[target], enabled: true, crop }
    });
  }

  function normalizeProfileName(name, fallback = "Profile") {
    const normalized = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
    return (normalized || fallback).slice(0, MAX_PROFILE_NAME_LENGTH);
  }

  function createProfileId() {
    return globalThis.crypto?.randomUUID?.()
      ?? `profile_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function getAvailableProfileShortcutSlot(profiles = []) {
    const usedSlots = new Set(
      profiles
        .map((profile) => profile?.shortcutSlot)
        .filter((slot) => Number.isInteger(slot) && slot >= 1 && slot <= MAX_PROFILES_PER_CHANNEL)
    );
    for (let slot = 1; slot <= MAX_PROFILES_PER_CHANNEL; slot += 1) {
      if (!usedSlots.has(slot)) return slot;
    }
    return null;
  }

  function createProfileStore(profile, translate = (message) => message) {
    const normalizedProfile = normalizeProfile(profile);
    if (!normalizedProfile) return null;
    return {
      version: PROFILE_STORE_VERSION,
      autoStart: false,
      activeProfileId: DEFAULT_PROFILE_ID,
      profiles: [{
        id: DEFAULT_PROFILE_ID,
        name: translate("Default"),
        shortcutSlot: 1,
        ...normalizedProfile
      }]
    };
  }

  function normalizeProfileStore(stored, translate = (message) => message) {
    if (!stored) return null;
    if (![2, PROFILE_STORE_VERSION].includes(stored.version) || !Array.isArray(stored.profiles)) {
      return createProfileStore(stored, translate);
    }

    const usedIds = new Set();
    const usedShortcutSlots = new Set();
    const profiles = [];
    for (const storedProfile of stored.profiles.slice(0, MAX_PROFILES_PER_CHANNEL)) {
      const profile = normalizeProfile(storedProfile);
      if (!profile) continue;
      let id = typeof storedProfile.id === "string" && storedProfile.id
        ? storedProfile.id.slice(0, 80)
        : createProfileId();
      while (usedIds.has(id)) id = createProfileId();
      usedIds.add(id);
      const requestedShortcutSlot = Number.isInteger(storedProfile.shortcutSlot)
        && storedProfile.shortcutSlot >= 1
        && storedProfile.shortcutSlot <= MAX_PROFILES_PER_CHANNEL
        && !usedShortcutSlots.has(storedProfile.shortcutSlot)
        ? storedProfile.shortcutSlot
        : null;
      const shortcutSlot = requestedShortcutSlot
        ?? getAvailableProfileShortcutSlot(profiles);
      if (shortcutSlot === null) continue;
      usedShortcutSlots.add(shortcutSlot);
      profiles.push({
        id,
        name: normalizeProfileName(
          storedProfile.name,
          translate("Profile {number}", { number: profiles.length + 1 })
        ),
        shortcutSlot,
        ...profile
      });
    }

    if (!profiles.length) return null;
    return {
      version: PROFILE_STORE_VERSION,
      autoStart: stored.autoStart === true,
      activeProfileId: profiles.some(({ id }) => id === stored.activeProfileId)
        ? stored.activeProfileId
        : profiles[0].id,
      profiles
    };
  }

  function stringifyCanonicalStorageValue(value) {
    return JSON.stringify(value, (_key, nestedValue) => {
      if (
        nestedValue === null
        || typeof nestedValue !== "object"
        || Array.isArray(nestedValue)
      ) {
        return nestedValue;
      }
      return Object.fromEntries(
        Object.keys(nestedValue)
          .sort()
          .map((key) => [key, nestedValue[key]])
      );
    });
  }

  function getChannelPointsKey(channel) {
    if (typeof channel !== "string") return null;
    const name = channel.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,25}$/.test(name) || RESERVED_TWITCH_PATHS.has(name)) return null;
    return `${CHANNEL_POINTS_KEY_PREFIX}${name}`;
  }

  function getOwnedStorageKeys(storage = {}) {
    return Object.keys(storage).filter((key) => (
      key.startsWith(PROFILE_KEY_PREFIX)
      || key === VIEW_HINT_SEEN_KEY
      || key === ONBOARDING_COMPLETE_KEY
      || key === CHANNEL_POINTS_AUTO_CLAIM_KEY
      || key.startsWith(CHANNEL_POINTS_KEY_PREFIX)
      || key.startsWith(LEGACY_KEY_PREFIX)
    ));
  }

  function isRuntimeMessage(message, type) {
    return Boolean(
      message
      && typeof message === "object"
      && !Array.isArray(message)
      && message.type === type
    );
  }

  globalThis.StreamCropCore = Object.freeze({
    ROOT_ID,
    PROFILE_KEY_PREFIX,
    ONBOARDING_COMPLETE_KEY,
    VIEW_HINT_SEEN_KEY,
    CHANNEL_POINTS_AUTO_CLAIM_KEY,
    CHANNEL_POINTS_KEY_PREFIX,
    getChannelPointsKey,
    PROFILE_STORE_VERSION,
    DEFAULT_PROFILE_ID,
    MAX_PROFILES_PER_CHANNEL,
    MAX_PROFILE_NAME_LENGTH,
    THUMBNAIL_CORNERS,
    DEFAULT_THUMBNAIL_CORNER,
    DEFAULT_SECONDARY_THUMBNAIL_CORNER,
    THUMBNAIL_SIZES,
    DEFAULT_THUMBNAIL_SIZE,
    LEGACY_KEY_PREFIX,
    LEGACY_PROFILE_KEY_PREFIX,
    LEGACY_CHANNEL_POINTS_AUTO_CLAIM_KEY,
    clamp,
    resolveUILanguage,
    createTranslator,
    getChannelProfileKey,
    getPointsChannelFromUrl,
    createEventScope,
    normalizeCrop,
    resizeSelectionCrop,
    normalizeThumbnailCorner,
    getNextThumbnailCorner,
    normalizeThumbnailSize,
    getNextThumbnailSize,
    getThumbnailDimensions,
    getThumbnailLayout,
    normalizeProfile,
    updateProfileThumbnailCrop,
    normalizeProfileName,
    createProfileId,
    getAvailableProfileShortcutSlot,
    createProfileStore,
    normalizeProfileStore,
    stringifyCanonicalStorageValue,
    getOwnedStorageKeys,
    isRuntimeMessage
  });
})();
