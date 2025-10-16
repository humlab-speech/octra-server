import VispOctraApiServer from "./VispOctraApiServer.class.js";

let application = null;

process.on('SIGINT', () => {
  console.log("SIGINT received");
  application.shutdown();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log("SIGTERM received");
  application.shutdown();
  process.exit(0);
});

application = new VispOctraApiServer().run();

