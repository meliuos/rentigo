# ESB 2 (back-office): WSO2 Micro Integrator with the Synapse configuration of this folder.
FROM wso2/wso2mi:4.3.0
ARG MI_HOME=/home/wso2carbon/wso2mi-4.3.0
# Adds the APIs, endpoints and sequences next to the default ones
COPY --chown=wso2carbon:wso2 synapse-configs/ ${MI_HOME}/repository/deployment/server/synapse-configs/
COPY --chown=wso2carbon:wso2 conf/problem-json.toml /tmp/problem-json.toml
RUN cat /tmp/problem-json.toml >> ${MI_HOME}/conf/deployment.toml
# 8290 HTTP (APIs), 8253 HTTPS, 9164 management API
EXPOSE 8290 8253 9164
