const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, runScript, plain } = require("./load");

function loadAccess(permissions) {
  const context = createContext({ chrome: { permissions } });
  runScript(context, "src/core.js");
  runScript(context, "src/site-adapters.js");
  runScript(context, "src/site-access.js");
  return context.StreamCropSiteAccess;
}

test("optionalSites lists the sites that need access", () => {
  const access = loadAccess({});
  assert.deepEqual(plain(access.optionalSites.map((site) => site.id)), ["youtube", "kick"]);
});

test("getMissingSites keeps only the sites without access and skips failed checks", async () => {
  const access = loadAccess({
    contains: async ({ origins }) => {
      if (origins[0] === "https://kick.com/*") throw new Error("unavailable");
      return false;
    }
  });
  assert.deepEqual(plain((await access.getMissingSites()).map((site) => site.id)), ["youtube"]);
});

test("request asks for the site origins and answers false when Chrome refuses or fails", async () => {
  const requests = [];
  let answer = () => Promise.resolve(true);
  const access = loadAccess({
    request: (request) => {
      requests.push(plain(request));
      return answer();
    }
  });
  const [youtube, kick] = access.optionalSites;
  assert.equal(await access.request(kick), true);
  answer = () => Promise.reject(new Error("no gesture"));
  assert.equal(await access.request(youtube), false);
  answer = () => { throw new Error("no gesture"); };
  assert.equal(await access.request(youtube), false);
  assert.deepEqual(requests, [{ origins: ["https://kick.com/*"] }, { origins: ["https://www.youtube.com/*"] },
    { origins: ["https://www.youtube.com/*"] }]);
});

test("onChange listens to added and removed access", () => {
  const listeners = { added: new Set(), removed: new Set() };
  const event = (set) => ({ addListener: (fn) => set.add(fn) });
  const access = loadAccess({ onAdded: event(listeners.added), onRemoved: event(listeners.removed) });
  let calls = 0;
  access.onChange(() => { calls += 1; });
  assert.equal(listeners.added.size, 1);
  assert.equal(listeners.removed.size, 1);
  for (const fn of [...listeners.added, ...listeners.removed]) fn({ origins: [] });
  assert.equal(calls, 2);
});
