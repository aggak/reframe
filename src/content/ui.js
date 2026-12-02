(() => {
  if (globalThis.StreamCropUI) return;

  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const ICON_DEFINITIONS = Object.freeze({
    menu: [["path", { d: "M3 5h14M3 10h14M3 15h14" }]],
    enlarge: [
      ["circle", { cx: "8.5", cy: "8.5", r: "5.5" }],
      ["path", { d: "m13 13 4 4M6 8.5h5M8.5 6v5" }]
    ],
    thumbnailSize: [
      ["rect", { x: "2", y: "3", width: "16", height: "14", rx: "2" }],
      ["path", { d: "m6 13 8-6M10 7h4v4M6 9v4h4" }]
    ],
    fullVideo: [
      ["rect", { x: "2", y: "4", width: "16", height: "12", rx: "1.5" }]
    ],
    crop: [
      ["path", { d: "M6 2v11a2 2 0 0 0 2 2h10" }],
      ["path", { d: "M2 6h11a2 2 0 0 1 2 2v10" }]
    ],
    stream: [
      ["rect", { x: "2.5", y: "4", width: "15", height: "12", rx: "2" }],
      ["path", { d: "m9 8 4 2-4 2Z", fill: "currentColor", stroke: "none" }]
    ],
    profiles: [
      ["rect", { x: "3", y: "7", width: "11", height: "10", rx: "1" }],
      ["path", { d: "M7 3h9a1 1 0 0 1 1 1v9" }]
    ],
    keyboard: [
      ["rect", { x: "2", y: "5", width: "16", height: "10", rx: "2" }],
      ["path", { d: "M5.5 8.5h1M9.5 8.5h1M13.5 8.5h1M6.5 11.5h7" }]
    ],
    sliders: [
      ["path", { d: "M4 5H9.5M14.5 5H16M4 10H6M11 10H16M4 15H8M13 15H16" }],
      ["path", { d: "M12 3v4M8.5 8v4M10.5 13v4" }]
    ],
    play: [
      ["path", { d: "m7 5 8 5-8 5Z", fill: "currentColor", stroke: "none" }]
    ],
    pause: [
      ["path", { d: "M7 5v10M13 5v10" }]
    ],
    volume: [
      ["path", { d: "M4 8h3l4-3v10l-4-3H4Z" }],
      ["path", { d: "M14 7.5a4 4 0 0 1 0 5" }]
    ],
    muted: [
      ["path", { d: "M4 8h3l4-3v10l-4-3H4Z" }],
      ["path", { d: "m14 8 4 4m0-4-4 4" }]
    ],
    plus: [
      ["path", { d: "M10 4v12M4 10h12" }]
    ],
    close: [
      ["path", { d: "m5 5 10 10M15 5 5 15" }]
    ],
    refresh: [
      ["path", { d: "M16 7V3l-2 2a7 7 0 1 0 2 8" }]
    ],
    left: [["path", { d: "m12 5-5 5 5 5" }]],
    right: [["path", { d: "m8 5 5 5-5 5" }]],
    check: [["path", { d: "m4 10 4 4 8-8" }]],
    trash: [
      ["path", {
        d: "M4 6h12M8 6V4h4v2",
        "data-stream-crop-icon-part": "trash-lid"
      }],
      ["path", { d: "M6 6l1 11h6l1-11M9 9v5M11 9v5" }]
    ],
    cornerBottomRight: [
      ["rect", { x: "2.5", y: "3.5", width: "15", height: "13", rx: "2" }],
      ["rect", { x: "10.5", y: "9.5", width: "5", height: "5", rx: "1", fill: "currentColor", stroke: "none" }]
    ],
    cornerBottomLeft: [
      ["rect", { x: "2.5", y: "3.5", width: "15", height: "13", rx: "2" }],
      ["rect", { x: "4.5", y: "9.5", width: "5", height: "5", rx: "1", fill: "currentColor", stroke: "none" }]
    ],
    cornerTopLeft: [
      ["rect", { x: "2.5", y: "3.5", width: "15", height: "13", rx: "2" }],
      ["rect", { x: "4.5", y: "5.5", width: "5", height: "5", rx: "1", fill: "currentColor", stroke: "none" }]
    ],
    cornerTopRight: [
      ["rect", { x: "2.5", y: "3.5", width: "15", height: "13", rx: "2" }],
      ["rect", { x: "10.5", y: "5.5", width: "5", height: "5", rx: "1", fill: "currentColor", stroke: "none" }]
    ],
    eye: [["path", { d: "M2 10s3-6 8-6 8 6 8 6-3 6-8 6-8-6-8-6Z" }],
      ["circle", { cx: "10", cy: "10", r: "2.5" }]],
    undo: [["path", { d: "M7 7H3V3M3 7a8 8 0 1 1 2 8" }]],
    redo: [["path", { d: "M17 7h4V3m0 4a8 8 0 1 0-2 8" }]]
  });

  function createIcon(name) {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    svg.dataset.streamCropIcon = name;
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    for (const [tag, attributes] of ICON_DEFINITIONS[name] ?? ICON_DEFINITIONS.crop) {
      const child = document.createElementNS(SVG_NAMESPACE, tag);
      for (const [attribute, value] of Object.entries(attributes)) {
        child.setAttribute(attribute, value);
      }
      svg.appendChild(child);
    }
    return svg;
  }

  const buttonContents = new WeakMap();

  function setButtonContent(button, label, iconName, { iconOnly = false, iconVariants = [] } = {}) {
    let contents = buttonContents.get(button);
    if (!contents) {
      const slot = document.createElement("span");
      slot.dataset.streamCropIconSlot = "";
      slot.setAttribute("aria-hidden", "true");
      const labelElement = document.createElement("span");
      labelElement.dataset.streamCropButtonLabel = "";
      const icons = new Map();
      for (const name of new Set([iconName, ...iconVariants])) {
        const icon = createIcon(name);
        icon.dataset.streamCropIconActive = String(name === iconName);
        icons.set(name, icon);
        slot.appendChild(icon);
      }
      if (icons.size > 1) slot.dataset.streamCropIconSwap = "";
      contents = { slot, labelElement, icons, iconName };
      buttonContents.set(button, contents);
      button.replaceChildren(slot, labelElement);
    }
    if (contents.iconName !== iconName) {
      if (!contents.icons.has(iconName)) {
        const icon = createIcon(iconName);
        contents.icons.set(iconName, icon);
        contents.slot.appendChild(icon);
      }
      for (const [name, icon] of contents.icons) {
        icon.dataset.streamCropIconActive = String(name === iconName);
      }
      contents.iconName = iconName;
    }
    if (iconOnly) button.dataset.streamCropIconOnly = "";
    else delete button.dataset.streamCropIconOnly;
    contents.labelElement.hidden = iconOnly;
    if (contents.labelElement.textContent !== label) {
      contents.labelElement.textContent = label;
    }
    button.setAttribute("aria-label", label);
    if (iconOnly) button.title = label;
  }

  function getOverlayHost() {
    const fullscreenElement = document.fullscreenElement;
    return fullscreenElement instanceof HTMLElement && !(fullscreenElement instanceof HTMLMediaElement)
      && !(fullscreenElement instanceof HTMLIFrameElement) ? fullscreenElement : document.documentElement;
  }

  function isPointInside(element, x, y) {
    const box = element.getBoundingClientRect();
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }

  async function getActionShortcut(fallback = "") {
    try {
      const response = await chrome.runtime.sendMessage({ type: "get-action-shortcut" });
      return response
        && typeof response.shortcut === "string"
        && response.shortcut.length <= 64
        ? response.shortcut
        : fallback;
    } catch {
      return fallback;
    }
  }

  function normalizeAriaKeyShortcut(shortcut) {
    const aliases = {
      Ctrl: "Control",
      MacCtrl: "Control",
      Command: "Meta",
      Option: "Alt",
      Search: "Meta"
    };
    return String(shortcut)
      .split("+")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => aliases[part] ?? part)
      .join("+");
  }

  function create({ t }) {
    const { ROOT_ID } = globalThis.StreamCropCore;

    function createButton(label, iconName, { kind = "secondary", type = "button", ...options } = {}) {
      const button = document.createElement("button");
      button.type = type;
      button.dataset.streamCropButton = kind;
      setButtonContent(button, t(label), iconName, options);
      return button;
    }

    function createThumbnailRows() {
      const group = document.createElement("fieldset");
      group.dataset.streamCropThumbnails = "";
      const legend = document.createElement("legend");
      legend.textContent = t("Thumbnails");
      const hint = document.createElement("p");
      hint.id = `${ROOT_ID}_thumbnails_hint`;
      hint.dataset.streamCropThumbnailsHint = "";
      hint.textContent = t("You can hide a thumbnail without losing its settings.");
      group.append(legend, hint);

      const definitions = [
        { key: "thumbnail", marker: "A", name: "Thumbnail A", prefix: "streamCropThumbnail",
          cropLabel: "Crop thumbnail A", resetLabel: "Remove the crop from thumbnail A",
          cornerIcon: "cornerBottomRight" },
        { key: "secondaryThumbnail", marker: "B", name: "Thumbnail B", prefix: "streamCropSecondaryThumbnail",
          cropLabel: "Crop thumbnail B", resetLabel: "Remove the crop from thumbnail B",
          cornerIcon: "cornerBottomLeft" }
      ];
      const rows = definitions.map(({ key, marker, name, prefix, cropLabel, resetLabel, cornerIcon }) => {
        const section = document.createElement("div");
        const label = document.createElement("label");
        const input = document.createElement("input");
        const view = document.createElement("div");
        const summary = document.createElement("span");
        const button = document.createElement("button");
        const canvas = document.createElement("canvas");
        const iconAction = { kind: "tertiary", iconOnly: true };
        const edit = createButton(cropLabel, "crop", iconAction);
        const reset = createButton(resetLabel, "refresh", iconAction);
        const position = createButton(name, cornerIcon, { ...iconAction,
          iconVariants: ["cornerBottomRight", "cornerBottomLeft", "cornerTopLeft", "cornerTopRight"] });
        const size = createButton(name, "thumbnailSize", iconAction);
        for (const [element, suffix] of [[section, "Section"], [input, "Toggle"], [view, "View"],
          [edit, "Edit"], [reset, "Reset"], [position, "Position"], [size, "Size"], [button, ""]]) {
          element.dataset[`${prefix}${suffix}`] = "";
        }
        input.type = "checkbox";
        input.id = `${ROOT_ID}_${key}_toggle`;
        label.htmlFor = input.id;
        const nameElement = document.createElement("span");
        nameElement.id = `${ROOT_ID}_${key}_name`;
        nameElement.textContent = t(name);
        label.append(input, nameElement);
        summary.id = `${ROOT_ID}_${key}_summary`;
        summary.dataset.streamCropThumbnailSummary = "";
        input.setAttribute("aria-describedby", `${summary.id} ${hint.id}`);
        input.setAttribute("aria-label", t("Show thumbnail {letter}", { letter: marker }));
        button.id = `${ROOT_ID}_${key}_image`;
        input.setAttribute("aria-controls", button.id);
        view.setAttribute("role", "group");
        view.setAttribute("aria-labelledby", nameElement.id);
        if (key === "thumbnail") view.id = `${ROOT_ID}_thumbnail_settings`;
        view.append(edit, reset, position, size);
        section.append(label, view, summary);
        const markerElement = document.createElement("span");
        markerElement.dataset.streamCropThumbnailMarker = "";
        markerElement.textContent = marker;
        markerElement.setAttribute("aria-hidden", "true");
        button.type = "button";
        button.setAttribute("aria-label", t("{thumbnail}: watch the full stream", { thumbnail: t(name) }));
        button.title = t("Watch the full stream");
        canvas.setAttribute("aria-hidden", "true");
        button.append(canvas, markerElement);
        group.append(section);
        return { key, name, marker, section, label, input, view, summary,
          edit, reset, position, size, button, canvas };
      });
      return { group, rows };
    }

    return { createIcon, setButtonContent, createButton, createThumbnailRows };
  }

  globalThis.StreamCropUI = Object.freeze({
    create, getOverlayHost, getActionShortcut, normalizeAriaKeyShortcut, isPointInside
  });
})();
