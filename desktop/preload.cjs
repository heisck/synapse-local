const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("synapseDesktop", {
  isDesktop: true,
  platform: process.platform,
});
