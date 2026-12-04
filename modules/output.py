# -*- encoding: utf-8 -*-
import sys
import json
import logging
import logging.handlers

from modules.formatter import GNMIFormatter, NETCONFFormatter
from config import(
    OutputConfig,
    OutputType,
    OutputFormat
)

class OutputHandler:
    """
    Consumes telemetry data and writes it to the configured destination.
    It will be used by the central manager class.

    Incoming data should be typed 'dictionary'. It should contain such fields:
    * 'data': base64 formatted response result
    * 'protocol': which protocol used for response
    * 'rpc': supported RPC for 'protocol'
    * 'format': output format

    NOTE: It's not the encoding rule defined at protocol.
    """

    def __init__(self, config:OutputConfig):
        self.name = config.name
        self.file_type = config.output_type
        self.format = config.format

        self._syslog_handler = None
        self._pretty = self.file_type in (OutputType.STDOUT, OutputType.STDERR)

        # Determine the output stream
        if self.file_type == OutputType.STDOUT:
            self.stream = sys.stdout
        elif self.file_type == OutputType.STDERR:
            self.stream = sys.stderr
        elif self.file_type == OutputType.FILE:
            self.stream = open(str(config.path), 'a')
            print(f"[Output] Created file sink: {config.path}")
        elif self.file_type == OutputType.SYSLOG:
            self.stream = None
            host = str(config.syslog_host)
            port = int(config.syslog_port or 514)
            self._syslog_handler = logging.handlers.SysLogHandler(address=(host, port))
        else:
            # default case is STDOUT
            self.stream = sys.stdout

    def write(self, message):
        """Formats and writes the message to the defined stream"""
        if isinstance(message, list):
            for item in message:
                self.write(item)
            return

        raw_data = message.get('data')
        error_val = message.get('error')
        protocol = message.get('protocol')
        sub_name = message.get('subscription_name', '')
        rpc = message.get('rpc')

        meta = {
            'source': message.get('target'),
        }
        if message.get('op_id'):
            meta['op_id'] = message.get('op_id')
        if sub_name != '':
            meta['subscription_name'] = sub_name
        meta = {k: v for k, v in meta.items() if v is not None}

        if error_val is not None:
            if self.format == 'json':
                err_payload = dict(meta)
                if rpc:
                    err_payload['rpc'] = rpc
                err_payload['data'] = None
                err_payload['error'] = str(error_val)
                output_str = self._dump_json(err_payload)
            elif self.format == 'xml':
                from xml.sax.saxutils import escape
                output_str = f"<rpc-error><error-message>{escape(str(error_val))}</error-message></rpc-error>"
            elif self.format == 'text':
                op_id = message.get('op_id')
                op_str = f"{rpc} | op_id: {op_id}" if (rpc and op_id) else (rpc or "")
                if op_str:
                    output_str = f"\n--- [Operation: {op_str}] ---\nError: {error_val}"
                else:
                    output_str = f"\nError: {error_val}"
            else:
                output_str = str(message)
            self._emit_output(output_str)
            return

        # Instantiate protocol formatter
        if protocol == 'netconf':
            self.formatter = NETCONFFormatter()
        else: # default is gNMI
            self.formatter = GNMIFormatter()

        if self.format in ['json', 'xml']:
            if self.format == 'json':
                formatted_data = self.formatter.format_json(raw_data, rpc=rpc, meta=meta)
                output_str = self._dump_json(formatted_data)
            elif self.format == 'xml':
                formatted_data = self.formatter.format_xml(raw_data, rpc=rpc, meta=meta, pretty=self._pretty)
                output_str = formatted_data
        elif self.format == 'text':
            formatted_data = self.formatter.format_text(raw_data)
            op_id = message.get('op_id')
            op_str = f"{rpc} | op_id: {op_id}" if (rpc and op_id) else (rpc or "")
            if op_str:
                output_str = f"\n--- [Operation: {op_str}] ---\n{formatted_data}"
            else:
                output_str = f"\n{formatted_data}"
        else:
            output_str = str(message)

        self._emit_output(output_str)

    def _dump_json(self, payload) -> str:
        """Serializes JSON prettified for CLI streams (stdout/stderr) and compact for file/syslog sinks."""
        if self._pretty:
            return json.dumps(payload, indent=2)
        return json.dumps(payload, separators=(',', ':'))

    def _emit_output(self, output_str: str) -> None:
        """Writes formatted output string to the configured stream or syslog handler."""
        if self.file_type == OutputType.SYSLOG and self._syslog_handler is not None:
            record = logging.LogRecord(
                name=f"netmgmt.output.{self.name}",
                level=logging.INFO,
                pathname="",
                lineno=0,
                msg=output_str,
                args=(),
                exc_info=None,
            )
            self._syslog_handler.emit(record)
            return
        if self.stream is not None:
            self.stream.write(output_str + '\n')
            self.stream.flush()
    
    def close(self):
        """Safely closes file handles and syslog handlers if they aren't standard system streams"""
        if self._syslog_handler is not None:
            self._syslog_handler.close()
            self._syslog_handler = None
        self._pretty = self.file_type in (OutputType.STDOUT, OutputType.STDERR)
        if self.stream is not None and self.stream not in (sys.stdout, sys.stderr):
            self.stream.close()
