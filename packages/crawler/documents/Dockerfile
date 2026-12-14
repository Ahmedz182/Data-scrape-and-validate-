ARG BASE_IMAGE
FROM ${BASE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pil poppler-utils tesseract-ocr fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY reader.py /opt/document-reader.py
USER 1000:1000
ENTRYPOINT ["python3", "/opt/document-reader.py"]
