// Adapts immutable session files to the local demo's srcdoc transport without changing durable events.
const desktopFileEvents = new Map();
const desktopFileLoads = new Map();

/** Finds the source-bearing object in a desktop event: an app slot, or a
 * test or check request. */
function desktopSource(event) {
  const p = event.payload;
  if (p.type !== "custom") return;
  if (p.name === "kit.slot" && String(p.data?.slot).startsWith("app:"))
    return p.data.value ?? undefined;
  if (p.name === "kit.request" && p.data?.name === "automate")
    return p.data.data;
  if (p.name === "kit.request" && p.data?.name === "check")
    return p.data.data?.app;
}

/** Reads declared app files through the authenticated host, never through the sandboxed app. */
function hydrateDesktopEvent(event) {
  const source = desktopSource(event);
  if (!source?.htmlFile || desktopFileEvents.has(event.sequence))
    return Promise.resolve();
  if (!/^files:desktop-apps\/[a-f0-9]{64}\.html$/.test(source.htmlFile))
    return Promise.reject(new Error("Invalid desktop app file"));
  if (!desktopFileLoads.has(event.sequence)) {
    desktopFileLoads.set(
      event.sequence,
      (async () => {
        const response = await session.readFile(source.htmlFile.slice(6));
        const html = await response.text();
        const hydrated = structuredClone(event);
        desktopSource(hydrated).html = html;
        desktopFileEvents.set(event.sequence, hydrated);
      })(),
    );
  }
  return desktopFileLoads.get(event.sequence);
}

/** Delays initial replay until its file references are readable; source stays out of session.log. */
function desktopFilesReady(installation) {
  if (!installation) return true;
  const pending = session.log.filter(
    (event) =>
      event.sequence > installation.sequence &&
      event.payload.sceneId === installation.scene.sceneId &&
      desktopSource(event)?.htmlFile &&
      !desktopFileEvents.has(event.sequence),
  );
  if (!pending.length) return true;
  Promise.all(pending.map(hydrateDesktopEvent))
    .then(refresh)
    .catch((error) =>
      showTranscript(`Could not load desktop files: ${error.message}`),
    );
  return false;
}
