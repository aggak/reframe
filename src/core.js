(() => {
  if (globalThis.StreamCropCore) return;

  const ROOT_ID = "__stream_crop_root";
  const SITE_HINT_DISMISSED_KEY = "siteHintDismissed";
  const PROFILE_KEY_PREFIX = "__stream_crop_profile:";
  const MENU_PORT_NAME = "reframe-menu";
  const PLAYER_MENU_CHANNEL = "reframe-player-menu";
  const PROFILE_STORE_VERSION = 3;
  const DEFAULT_PROFILE_ID = "default";
  const THUMBNAIL_CORNERS = Object.freeze(["top-left", "top-right", "bottom-right", "bottom-left"]);
  const DEFAULT_THUMBNAIL_CORNER = THUMBNAIL_CORNERS[0];
  const THUMBNAIL_SIZES = Object.freeze(["small", "medium", "large"]);
  const DEFAULT_THUMBNAIL_SIZE = THUMBNAIL_SIZES[0];
  const THUMBNAIL_DIMENSIONS = Object.freeze({
    small: Object.freeze({ scale: 0.28, max: 300, minWidth: 120, minHeight: 68 }),
    medium: Object.freeze({ scale: 0.4, max: 440, minWidth: 160, minHeight: 90 }),
    large: Object.freeze({ scale: 0.52, max: 580, minWidth: 200, minHeight: 112 })
  });
  const MAX_PROFILES_PER_CHANNEL = 3;
  const MAX_PROFILE_NAME_LENGTH = 32;
  const PROFILE_NAME_INPUT_LENGTH = 20;
  const LEGACY_KEY_PREFIX = "__twitch_facecam_";
  const LEGACY_PROFILE_KEY_PREFIX = `${LEGACY_KEY_PREFIX}profile:`;
  const RETIRED_CHANNEL_POINTS_KEY_PREFIX = "__stream_crop_channel_points";

  const PT_BR_MESSAGES = {
    "Reframe": "Reframe",
    "Preview frame": "Ver prévia",
    "Adjust crop": "Ajustar recorte",
    "Frame preview": "Prévia do enquadramento",
    "Check the frame before saving.": "Confira o enquadramento antes de salvar.",
    "Open a video first": "Abra um vídeo primeiro",
    "Waiting for the video to load…": "Aguardando o vídeo carregar…",
    "Loading video…": "Carregando vídeo…",
    "Start the video before opening Reframe.": "Inicie o vídeo para abrir o Reframe.",
    "Play the video first": "Dê play no vídeo",
    "Reload the page to try loading your saved profiles again.": "Recarregue a página para tentar carregar os perfis novamente.",
    "Reload the page": "Recarregue a página",
    "Enlarged region of the video": "Região ampliada do vídeo",
    "Cancel": "Cancelar",
    "Use the entire window": "Usar toda a janela",
    "Display": "Exibição",
    "The enlarged view fills the page, covering chat.": "A ampliação ocupa toda a área da página, cobrindo o chat.",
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
    "Profile": "Perfil",
    "Profiles": "Perfis",
    "Profile settings": "Configurar perfil",
    "Back to menu": "Voltar ao menu",
    "Open automatically": "Abrir automaticamente",
    "Opens this channel already enlarged": "Abre este canal já ampliado",
    "Stream": "Transmissão",
    "Volume": "Volume",
    "Return to crop": "Voltar ao recorte",
    "Press Esc to return to the crop": "Pressione Esc para voltar ao recorte",
    "Redraw": "Redesenhar",
    "Close": "Fechar",
    "Close enlarged view": "Fechar ampliação",
    "{total} of {count}": "{total} de {count}",
    "Name": "Nome",
    "New profile": "Novo perfil",
    "Name the profile before choosing its crop.": "Dê um nome ao perfil antes de escolher o recorte.",
    "Choose area": "Escolher área",
    "Edit frame": "Editar enquadramento",
    "Change area": "Alterar área",
    "Editing {name}": "Editando {name}",
    "Crop preview": "Prévia do recorte",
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
    "The stream could not be played": "Não foi possível reproduzir a transmissão",
    "Enter a profile name.": "Digite um nome para o perfil.",
    "That profile name is already in use.": "Esse nome de perfil já está em uso.",
    "Profile renamed": "Perfil renomeado",
    "Profile deleted": "Perfil excluído",
    "Thumbnail crop removed": "Recorte da miniatura removido",
    "Extension settings": "Configurações da extensão",
    "Settings": "Configurações",
    "Local data": "Dados locais",
    "Checking saved data…": "Verificando os dados salvos…",
    "No saved data.": "Nenhum dado salvo.",
    "Saved preferences": "Preferências salvas",
    "Try again": "Tentar novamente",
    "Profiles for 1 channel": "Perfis de 1 canal",
    "Profiles for {count} channels": "Perfis de {count} canais",
    "Could not load the saved data.": "Não foi possível carregar os dados salvos.",
    "Delete data": "Excluir dados",
    "Delete all data": "Excluir todos os dados",
    "Permanently deletes all profiles and preferences.": "Exclui permanentemente todos os perfis e preferências.",
    "Deleting…": "Excluindo…",
    "Extension data deleted": "Dados da extensão excluídos",
    "Data deleted": "Dados apagados",
    "Could not delete the saved data.": "Não foi possível excluir os dados salvos.",
    "Frame saved": "Enquadramento salvo",
    "Changes discarded": "Alterações descartadas",
    "Select frame": "Selecionar enquadramento",
    "Select an area of the stream to enlarge.": "Selecione uma área para ampliar.",
    "Open menu:": "Abrir menu:",
    "Default menu shortcut:": "Atalho padrão do menu:",
    "Menu shortcut: Not assigned": "Atalho do menu: não configurado",
    "Default": "Padrão",
    "Profile {number}": "Perfil {number}",
    "Delete profile": "Excluir perfil",
    "Delete all data?": "Excluir todos os dados?",
    "Undo": "Desfazer",
    "Dismiss": "Dispensar",
    "Profile restored": "Perfil restaurado",
    "Could not restore the profile.": "Não foi possível restaurar o perfil.",
    "Opening Reframe": "Abrindo o Reframe",
    "Open Reframe menu": "Abrir o menu do Reframe",
    "Open Reframe here to enlarge part of the video": "Abra o Reframe por aqui para ampliar uma parte do vídeo",
    "Open a stream or video": "Abra uma transmissão ou vídeo",
    "Open": "Abrir",
    "Open Twitch": "Abrir a Twitch",
    "Open {site}": "Abrir {site}",
    "Allow more sites ({count})": "Liberar outros sites ({count})",
    "Don't show again": "Não mostrar de novo",
    "You can still allow sites in the extension settings.": "Você ainda pode liberar sites nas opções da extensão.",
    "Could not save your preference.": "Não foi possível salvar sua preferência.",
    "Site access": "Acesso aos sites",
    "Allow": "Liberar",
    "Enabled": "Ativado",
    "Allow {site}": "Liberar {site}",
    "Reframe on {site}": "Reframe em {site}",
    "This site is not allowed yet": "Este site ainda não foi liberado",
    "Chrome will ask for your permission only once.": "O Chrome vai pedir sua permissão uma única vez.",
    "Access not allowed": "Acesso não liberado",
    "Without access to {site}, Reframe cannot enlarge its videos.": "Sem acesso ao site {site}, o Reframe não consegue ampliar os vídeos.",
    "Open a channel or video": "Abra um canal ou vídeo",
    "Reframe works on live streams and videos.": "O Reframe funciona em transmissões ao vivo e vídeos.",
    "Could not start on this tab": "Não foi possível iniciar nesta aba",
    "Reload the page and try again.": "Recarregue a página e tente novamente.",
    "Reload page": "Recarregar a página",
    "Could not find the video": "Não foi possível encontrar o vídeo",
    "Could not load your profiles": "Não foi possível carregar os perfis",
    "Could not update the profiles.": "Não foi possível atualizar os perfis.",
    "{percent}% · muted": "{percent}% · sem som",
    "Thumbnail": "Miniatura",
    "Show thumbnail": "Mostrar a miniatura",
    "Available while the crop is active": "Disponível com o enquadramento ativo",
    "You can hide the thumbnail without losing its settings.": "Você pode ocultar a miniatura sem perder os ajustes.",
    "Move the thumbnail from the {corner} to the {next}.": "Mover a miniatura do {corner} para o {next}.",
    "Change the thumbnail size from {size} to {next}.": "Alterar o tamanho da miniatura de {size} para {next}.",
    "Small · {corner}": "Pequena · {corner}",
    "Medium · {corner}": "Média · {corner}",
    "Large · {corner}": "Grande · {corner}",
    "Watch the full stream": "Ver a transmissão inteira",
    "Back to player": "Voltar ao player",
    "Thumbnail: watch the full stream": "Miniatura: ver a transmissão inteira",
    "Crop thumbnail": "Recortar miniatura",
    "Remove the thumbnail crop": "Remover o recorte da miniatura",
    "Thumbnail preview": "Prévia da miniatura",
    "Thumbnail saved": "Miniatura salva",
    "Could not save the thumbnail.": "Não foi possível salvar a miniatura.",
    "small": "pequeno",
    "medium": "médio",
    "large": "grande",
    "bottom right corner": "canto inferior direito",
    "bottom left corner": "canto inferior esquerdo",
    "top left corner": "canto superior esquerdo",
    "top right corner": "canto superior direito",
    "The player audio controls are temporarily unavailable.": "Os controles de áudio do player estão indisponíveis no momento.",
    "Waiting for the video to reconnect…": "Aguardando a reconexão do vídeo…",
    "Profiles changed, reopen Reframe": "Perfis mudaram, reabra o Reframe",
    "Shortcut {number}": "Atalho {number}",
    "checking…": "verificando…",
    "not assigned": "não configurado",
    "Not assigned": "Não configurado",
    "Set up": "Configurar",
    "Change": "Alterar",
    "Set up shortcut {number} in Chrome.": "Configurar o atalho {number} no Chrome.",
    "Change shortcut {number} ({shortcut}) in Chrome.": "Alterar o atalho {number} ({shortcut}) no Chrome.",
    "No profile on shortcut {number}": "Atalho {number} sem perfil",
    "Profile {name} selected": "Perfil {name} selecionado",
    "Finish before switching": "Termine antes de trocar",
    "Could not open Chrome shortcut settings.": "Não foi possível abrir as configurações de atalhos do Chrome.",
    "Ad break: showing the full stream": "Intervalo comercial: mostrando a transmissão inteira",
    "Select new frame": "Selecionar novo enquadramento",
    "Enlarge with": "Ampliar com",
    "Last used": "Último usado",
    "Welcome to Reframe": "Boas-vindas ao Reframe",
    "Enlarge the part of a stream or video you want to follow.": "Amplie a parte da transmissão ou do vídeo que você quer acompanhar.",
    "Where it works": "Onde funciona",
    "Checking access…": "Verificando o acesso…",
    "Could not check access": "Não foi possível verificar o acesso",
    "Ready to use": "Pronto para usar",
    "Needs your permission": "Precisa da sua permissão",
    "Keep Reframe at hand": "Deixe o Reframe à mão",
    "Chrome keeps new extensions in the puzzle piece menu next to the address bar. Open it and click the pin beside Reframe to keep its icon on the toolbar.": "O Chrome guarda as extensões novas no menu da peça de quebra-cabeça, ao lado da barra de endereço. Abra esse menu e clique no alfinete ao lado do Reframe para deixar o ícone dele na barra de ferramentas.",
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

  function createDefaultThumbnail() {
    return { enabled: false, crop: null,
      corner: DEFAULT_THUMBNAIL_CORNER, size: DEFAULT_THUMBNAIL_SIZE };
  }

  function getThumbnailDimensions(size, aspect, availableWidth, availableHeight) {
    const preset = THUMBNAIL_DIMENSIONS[normalizeThumbnailSize(size)];
    const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const maxWidth = Math.max(0, Math.min(preset.max, availableWidth));
    const maxHeight = Math.max(0, Math.min(preset.max, availableHeight));
    const preferredWidth = Math.min(availableWidth * preset.scale,
      availableHeight * (preset.scale + 0.02) * ratio);
    const minimumWidth = Math.max(Math.min(preset.minWidth, availableWidth * preset.scale),
      Math.min(preset.minHeight, availableHeight * (preset.scale + 0.02)) * ratio);
    const width = Math.min(maxWidth, maxHeight * ratio, Math.max(preferredWidth, minimumWidth));
    return { width, height: width / ratio };
  }

  function getThumbnailLayout(thumbnail, { width, height, topRightInset = 12 }) {
    if (!(width > 0 && height > 0) || !thumbnail?.enabled) return null;
    const corner = normalizeThumbnailCorner(thumbnail.corner);
    const margin = Math.min(12, width / 4, height / 4);
    const top = corner === "top-right"
      ? clamp(topRightInset, margin, height - margin * 2) : margin;
    const dimensions = getThumbnailDimensions(thumbnail.size, thumbnail.aspect,
      width - margin * 2, height - top - margin);
    return { corner, ...dimensions,
      x: corner.endsWith("right") ? width - margin - dimensions.width : margin,
      y: corner.startsWith("bottom") ? height - margin - dimensions.height : top };
  }

  function normalizeProfile(profile) {
    const crop = normalizeCrop(profile?.crop);
    if (!crop) return null;
    const useSecondary = profile.thumbnail?.enabled !== true && Boolean(profile.secondaryThumbnail)
      && (profile.secondaryThumbnail.enabled === true || !profile.thumbnail);
    const thumbnail = useSecondary ? profile.secondaryThumbnail : profile.thumbnail;
    const fallbackCorner = useSecondary ? "bottom-left" : DEFAULT_THUMBNAIL_CORNER;
    const normalizedThumbnail = thumbnail && typeof thumbnail === "object" ? {
      enabled: thumbnail.enabled === true,
      crop: normalizeCrop(thumbnail.crop),
      corner: normalizeThumbnailCorner(thumbnail.corner, fallbackCorner),
      size: normalizeThumbnailSize(thumbnail.size)
    } : null;
    const legacyUntouchedThumbnail = Boolean(normalizedThumbnail) && !useSecondary
      && !normalizedThumbnail.enabled && !normalizedThumbnail.crop
      && normalizedThumbnail.corner === "bottom-right"
      && normalizedThumbnail.size === DEFAULT_THUMBNAIL_SIZE;
    return {
      crop,
      viewMode: ["player", "fullscreen"].includes(profile.viewMode) ? profile.viewMode : "player",
      ...(normalizedThumbnail && !legacyUntouchedThumbnail ? { thumbnail: normalizedThumbnail } : {})
    };
  }

  function updateProfileThumbnailCrop(profile, crop) {
    if (!normalizeCrop(crop)) return null;
    const normalized = normalizeProfile(profile);
    if (!normalized) return null;
    return normalizeProfile({ ...normalized,
      thumbnail: { ...normalized.thumbnail, enabled: true, crop }
    });
  }

  function normalizeProfileName(name, fallback = "Profile") {
    const normalized = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
    return (normalized || fallback).slice(0, MAX_PROFILE_NAME_LENGTH);
  }

  function shortenProfileName(name) {
    const text = String(name ?? "");
    return text.length > PROFILE_NAME_INPUT_LENGTH
      ? `${text.slice(0, PROFILE_NAME_INPUT_LENGTH - 1).trimEnd()}…`
      : text;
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

  function appendNewProfile(store, translate = (message) => message) {
    const profiles = Array.isArray(store?.profiles) ? store.profiles : [];
    const shortcutSlot = getAvailableProfileShortcutSlot(profiles);
    const source = profiles.find(({ id }) => id === store?.activeProfileId) ?? profiles[0];
    if (!source || shortcutSlot === null || profiles.length >= MAX_PROFILES_PER_CHANNEL) return null;
    const usedNames = new Set(profiles.map(({ name }) => String(name).toLocaleLowerCase("en")));
    let number = shortcutSlot;
    let name = normalizeProfileName(translate("Profile {number}", { number }));
    while (usedNames.has(name.toLocaleLowerCase("en"))) {
      number += 1;
      name = normalizeProfileName(translate("Profile {number}", { number }));
    }
    const profile = { ...source, crop: { ...source.crop }, id: createProfileId(), name, shortcutSlot };
    return { ...store, activeProfileId: profile.id, profiles: [...profiles, profile] };
  }

  function normalizeProfileStore(stored, translate = (message) => message) {
    if (!stored) return null;
    if (![2, PROFILE_STORE_VERSION].includes(stored.version) || !Array.isArray(stored.profiles)) {
      return createProfileStore(stored, translate);
    }

    const usedIds = new Set();
    const usedShortcutSlots = new Set();
    const profiles = [];
    for (const storedProfile of stored.profiles) {
      if (profiles.length >= MAX_PROFILES_PER_CHANNEL) break;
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

  function getOwnedStorageKeys(storage = {}) {
    return Object.keys(storage).filter((key) => (
      key === SITE_HINT_DISMISSED_KEY
      || key.startsWith(PROFILE_KEY_PREFIX)
      || key.startsWith(LEGACY_KEY_PREFIX)
      || key.startsWith(RETIRED_CHANNEL_POINTS_KEY_PREFIX)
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
    SITE_HINT_DISMISSED_KEY,
    MENU_PORT_NAME,
    PLAYER_MENU_CHANNEL,
    PROFILE_STORE_VERSION,
    DEFAULT_PROFILE_ID,
    MAX_PROFILES_PER_CHANNEL,
    MAX_PROFILE_NAME_LENGTH,
    PROFILE_NAME_INPUT_LENGTH,
    THUMBNAIL_CORNERS,
    DEFAULT_THUMBNAIL_CORNER,
    THUMBNAIL_SIZES,
    DEFAULT_THUMBNAIL_SIZE,
    LEGACY_KEY_PREFIX,
    LEGACY_PROFILE_KEY_PREFIX,
    RETIRED_CHANNEL_POINTS_KEY_PREFIX,
    clamp,
    resolveUILanguage,
    createTranslator,
    createEventScope,
    normalizeCrop,
    resizeSelectionCrop,
    normalizeThumbnailCorner,
    getNextThumbnailCorner,
    normalizeThumbnailSize,
    getNextThumbnailSize,
    createDefaultThumbnail,
    getThumbnailDimensions,
    getThumbnailLayout,
    normalizeProfile,
    updateProfileThumbnailCrop,
    normalizeProfileName,
    shortenProfileName,
    createProfileId,
    getAvailableProfileShortcutSlot,
    createProfileStore,
    appendNewProfile,
    normalizeProfileStore,
    stringifyCanonicalStorageValue,
    getOwnedStorageKeys,
    isRuntimeMessage
  });
})();
