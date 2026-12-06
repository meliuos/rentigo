# Camunda 7.24 Run (édition communautaire), construite depuis le zip officiel de Camunda.
# L'image publique camunda/camunda-bpm-platform n'existe plus sur Docker Hub : on la reconstruit ici.
# On ajoute le connecteur HTTP (connectorId « http-connector », celui du TP3) : Camunda Run
# contient le plugin Connect, mais pas le client HTTP lui-même.
#
# Construite automatiquement par « docker compose up » ; à la main : docker compose build camunda

FROM alpine:3.22 AS fetch
ARG CAMUNDA_MINOR=7.24
ARG CAMUNDA_VERSION=7.24.0
# Empreinte SHA-1 publiée par Maven Central pour camunda-connect-connectors-all-7.24.0.jar
ARG CONNECTORS_SHA1=9a5a6165ef2ad19cac2c775bd52de25602321855
WORKDIR /tmp
RUN set -eux; \
    wget -q -O run.zip "https://downloads.camunda.cloud/release/camunda-bpm/run/${CAMUNDA_MINOR}/camunda-bpm-run-${CAMUNDA_VERSION}.zip"; \
    mkdir /camunda; \
    unzip -q run.zip -d /camunda; \
    if [ ! -f /camunda/start.sh ]; then \
      start="$(find /camunda -maxdepth 3 -name start.sh | head -n 1)"; \
      test -n "$start"; \
      mv "$(dirname "$start")"/* /camunda/; \
    fi; \
    test -f /camunda/start.sh; \
    mkdir -p /camunda/configuration/userlib; \
    jar="camunda-connect-connectors-all-${CAMUNDA_VERSION}.jar"; \
    wget -q -O "/camunda/configuration/userlib/${jar}" \
      "https://repo1.maven.org/maven2/org/camunda/connect/camunda-connect-connectors-all/${CAMUNDA_VERSION}/${jar}"; \
    echo "${CONNECTORS_SHA1}  /camunda/configuration/userlib/${jar}" | sha1sum -c -; \
    find /camunda -name '*.sh' -exec chmod +x {} +

FROM eclipse-temurin:21-jre
COPY --from=fetch /camunda /camunda
WORKDIR /camunda
EXPOSE 8080
# Webapps (Cockpit, Tasklist, Admin) et API REST, sans l'application d'exemple
CMD ["./start.sh", "--webapps", "--rest"]
