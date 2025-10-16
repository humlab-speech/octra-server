FROM node:20

WORKDIR /app

# Install git and clean up afterwards
RUN apt-get update && \
    apt-get install -y git nano && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

RUN npm install -g nodemon

EXPOSE 80

CMD ["sh", "-c", "if [ \"$MODE\" = \"dev\" ]; then nodemon --legacy-watch --watch /visp-octra-server/src /visp-octra-server/src/main.js; else node /visp-octra-server/src/main.js; fi"]
