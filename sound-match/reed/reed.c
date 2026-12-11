// Reed: the second synth of the Sound Match checks, a real CLAP instrument that is not Surge in any respect the
// host could have assumed: 7 parameters with their own ids, names and ranges, a binary state of its own, two-operator
// voices that start at phase 0, so a render repeats bit for bit. reed.mjs holds the same arithmetic in JavaScript.
// Built by build.sh with emcc 3.1.51 (sources.json records the digests):
// emcc reed.c -O2 -I<clap>/include -o reed.wasm -sSTANDALONE_WASM=1 --no-entry
//      -sEXPORTED_FUNCTIONS=_malloc,_free -Wl,--export=clap_entry -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=4MB
//      -sSTACK_SIZE=256KB -sALLOW_TABLE_GROWTH=1 -sERROR_ON_UNDEFINED_SYMBOLS=1

#include <clap/clap.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define VOICES 8
#define PARAMS 7
#define LEVEL 0
#define DETUNE 1
#define HARMONIC 2
#define BRIGHTNESS 3
#define ATTACK 4
#define RELEASE 5
#define PAN 6
#define STATE_VERSION 1
#define TWO_PI 6.283185307179586

void emscripten_notify_memory_growth(size_t index) {(void) index;}

typedef struct {
    clap_id id;
    const char *name;
    double min, max, initial;
    uint32_t flags;
} Param;

static const Param table[PARAMS] = {
    {11, "Level", 0.0, 1.0, 0.5, CLAP_PARAM_IS_AUTOMATABLE},
    {12, "Detune Cents", -50.0, 50.0, 0.0, CLAP_PARAM_IS_AUTOMATABLE},
    {20, "Harmonic", 1.0, 8.0, 2.0, CLAP_PARAM_IS_AUTOMATABLE | CLAP_PARAM_IS_STEPPED},
    {21, "Brightness", 0.0, 1.0, 0.25, CLAP_PARAM_IS_AUTOMATABLE},
    {30, "Attack Ms", 1.0, 500.0, 10.0, CLAP_PARAM_IS_AUTOMATABLE},
    {31, "Release Ms", 1.0, 2000.0, 200.0, CLAP_PARAM_IS_AUTOMATABLE},
    {40, "Pan", -1.0, 1.0, 0.0, CLAP_PARAM_IS_AUTOMATABLE}
};

typedef struct {
    int active, gate, key, channel;
    double phase, level, velocity;
} Voice;

typedef struct {
    clap_plugin_t plugin;
    const clap_host_t *host;
    const clap_host_params_t *host_params;
    double sample_rate;
    double values[PARAMS];
    Voice voices[VOICES];
} Reed;

static const char *features[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SYNTHESIZER, CLAP_PLUGIN_FEATURE_STEREO, NULL};

static const clap_plugin_descriptor_t descriptor = {
    .clap_version = CLAP_VERSION_INIT,
    .id = "test.sound-match.reed",
    .name = "Reed",
    .vendor = "Sound Match checks",
    .url = "", .manual_url = "", .support_url = "",
    .version = "0.2.0",
    .description = "A two-operator test instrument",
    .features = features
};

static int index_of(clap_id id) {
    for (int index = 0; index < PARAMS; index++) {if (table[index].id == id) {return index;}}
    return -1;
}

static void note_on(Reed *reed, int key, int channel, double velocity) {
    Voice *target = NULL;
    for (int i = 0; i < VOICES && target == NULL; i++) {if (!reed->voices[i].active) {target = &reed->voices[i];}}
    if (target == NULL) {target = &reed->voices[0];}
    *target = (Voice) {.active = 1, .gate = 1, .key = key, .channel = channel, .phase = 0.0, .level = 0.0, .velocity = velocity};
}

static void note_off(Reed *reed, int key, int channel) {
    for (int i = 0; i < VOICES; i++) {
        Voice *voice = &reed->voices[i];
        if (voice->active && voice->key == key && voice->channel == channel) {voice->gate = 0;}
    }
}

static void handle_event(Reed *reed, const clap_event_header_t *header) {
    if (header->space_id != CLAP_CORE_EVENT_SPACE_ID) {return;}
    if (header->type == CLAP_EVENT_NOTE_ON) {
        const clap_event_note_t *note = (const clap_event_note_t *) header;
        note_on(reed, note->key, note->channel, note->velocity);
    } else if (header->type == CLAP_EVENT_NOTE_OFF) {
        const clap_event_note_t *note = (const clap_event_note_t *) header;
        note_off(reed, note->key, note->channel);
    } else if (header->type == CLAP_EVENT_PARAM_VALUE) {
        const clap_event_param_value_t *param = (const clap_event_param_value_t *) header;
        const int index = index_of(param->param_id);
        if (index >= 0) {reed->values[index] = param->value;}
    }
}

static void render(Reed *reed, float *left, float *right, uint32_t from, uint32_t to) {
    const double *values = reed->values;
    const double attack = 1.0 / (values[ATTACK] * 0.001 * reed->sample_rate);
    const double release = 1.0 / (values[RELEASE] * 0.001 * reed->sample_rate);
    const double harmonic = floor(values[HARMONIC] + 0.5);
    const double pan = values[PAN];
    for (uint32_t frame = from; frame < to; frame++) {
        double sum = 0.0;
        for (int i = 0; i < VOICES; i++) {
            Voice *voice = &reed->voices[i];
            if (!voice->active) {continue;}
            if (voice->gate) {
                voice->level += attack;
                if (voice->level > 1.0) {voice->level = 1.0;}
            } else {
                voice->level -= release;
                if (voice->level <= 0.0) {
                    voice->active = 0;
                    continue;
                }
            }
            sum += (sin(TWO_PI * voice->phase) + values[BRIGHTNESS] * sin(TWO_PI * voice->phase * harmonic))
                * voice->level * voice->velocity;
            voice->phase += 440.0 * pow(2.0, (voice->key - 69 + values[DETUNE] / 100.0) / 12.0) / reed->sample_rate;
            if (voice->phase >= 1.0) {voice->phase -= 1.0;}
        }
        const double mono = sum * values[LEVEL] * 0.25;
        left[frame] = (float) (mono * (pan > 0.0 ? 1.0 - pan : 1.0));
        right[frame] = (float) (mono * (pan < 0.0 ? 1.0 + pan : 1.0));
    }
}

static bool reed_init(const clap_plugin_t *plugin) {
    Reed *reed = (Reed *) plugin->plugin_data;
    reed->host_params = (const clap_host_params_t *) reed->host->get_extension(reed->host, CLAP_EXT_PARAMS);
    return true;
}

static void reed_destroy(const clap_plugin_t *plugin) {free(plugin->plugin_data);}

static bool reed_activate(const clap_plugin_t *plugin, double sample_rate, uint32_t min_frames, uint32_t max_frames) {
    (void) min_frames; (void) max_frames;
    ((Reed *) plugin->plugin_data)->sample_rate = sample_rate;
    return true;
}

static void reed_noop(const clap_plugin_t *plugin) {(void) plugin;}

static bool reed_start_processing(const clap_plugin_t *plugin) {(void) plugin; return true;}

static void reed_reset(const clap_plugin_t *plugin) {
    Reed *reed = (Reed *) plugin->plugin_data;
    memset(reed->voices, 0, sizeof(reed->voices));
}

static clap_process_status reed_process(const clap_plugin_t *plugin, const clap_process_t *process) {
    Reed *reed = (Reed *) plugin->plugin_data;
    if (process->audio_outputs_count < 1 || process->audio_outputs[0].channel_count < 2) {return CLAP_PROCESS_ERROR;}
    float *left = process->audio_outputs[0].data32[0];
    float *right = process->audio_outputs[0].data32[1];
    const uint32_t frames = process->frames_count;
    const uint32_t count = process->in_events->size(process->in_events);
    uint32_t position = 0;
    for (uint32_t index = 0; index < count; index++) {
        const clap_event_header_t *header = process->in_events->get(process->in_events, index);
        const uint32_t time = header->time < frames ? header->time : frames;
        if (time > position) {
            render(reed, left, right, position, time);
            position = time;
        }
        handle_event(reed, header);
    }
    render(reed, left, right, position, frames);
    return CLAP_PROCESS_CONTINUE;
}

static uint32_t audio_ports_count(const clap_plugin_t *plugin, bool is_input) {(void) plugin; return is_input ? 0 : 1;}

static bool audio_ports_get(const clap_plugin_t *plugin, uint32_t index, bool is_input, clap_audio_port_info_t *info) {
    (void) plugin;
    if (is_input || index > 0) {return false;}
    info->id = 0;
    strcpy(info->name, "Output");
    info->flags = CLAP_AUDIO_PORT_IS_MAIN;
    info->channel_count = 2;
    info->port_type = CLAP_PORT_STEREO;
    info->in_place_pair = CLAP_INVALID_ID;
    return true;
}

static const clap_plugin_audio_ports_t audio_ports = {.count = audio_ports_count, .get = audio_ports_get};

static uint32_t note_ports_count(const clap_plugin_t *plugin, bool is_input) {(void) plugin; return is_input ? 1 : 0;}

static bool note_ports_get(const clap_plugin_t *plugin, uint32_t index, bool is_input, clap_note_port_info_t *info) {
    (void) plugin;
    if (!is_input || index > 0) {return false;}
    info->id = 0;
    info->supported_dialects = CLAP_NOTE_DIALECT_CLAP;
    info->preferred_dialect = CLAP_NOTE_DIALECT_CLAP;
    strcpy(info->name, "Notes");
    return true;
}

static const clap_plugin_note_ports_t note_ports = {.count = note_ports_count, .get = note_ports_get};

static uint32_t params_count(const clap_plugin_t *plugin) {(void) plugin; return PARAMS;}

static bool params_get_info(const clap_plugin_t *plugin, uint32_t index, clap_param_info_t *info) {
    (void) plugin;
    if (index >= PARAMS) {return false;}
    memset(info, 0, sizeof(*info));
    info->id = table[index].id;
    info->flags = table[index].flags;
    strcpy(info->name, table[index].name);
    info->min_value = table[index].min;
    info->max_value = table[index].max;
    info->default_value = table[index].initial;
    return true;
}

static bool params_get_value(const clap_plugin_t *plugin, clap_id id, double *value) {
    const int index = index_of(id);
    if (index < 0) {return false;}
    *value = ((Reed *) plugin->plugin_data)->values[index];
    return true;
}

static bool params_value_to_text(const clap_plugin_t *plugin, clap_id id, double value, char *text, uint32_t size) {
    (void) plugin; (void) id; (void) value; (void) text; (void) size;
    return false;
}

static bool params_text_to_value(const clap_plugin_t *plugin, clap_id id, const char *text, double *value) {
    (void) plugin; (void) id; (void) text; (void) value;
    return false;
}

static void params_flush(const clap_plugin_t *plugin, const clap_input_events_t *in, const clap_output_events_t *out) {
    (void) out;
    Reed *reed = (Reed *) plugin->plugin_data;
    const uint32_t count = in->size(in);
    for (uint32_t index = 0; index < count; index++) {handle_event(reed, in->get(in, index));}
}

static const clap_plugin_params_t params = {
    .count = params_count, .get_info = params_get_info, .get_value = params_get_value,
    .value_to_text = params_value_to_text, .text_to_value = params_text_to_value, .flush = params_flush
};

// state: "REED", u32 version, u32 count, then count rows of u32 id and f64 value, little endian
static bool write_all(const clap_ostream_t *stream, const void *bytes, uint64_t size) {
    return stream->write(stream, bytes, size) == (int64_t) size;
}

static bool read_all(const clap_istream_t *stream, void *bytes, uint64_t size) {
    return stream->read(stream, bytes, size) == (int64_t) size;
}

static bool state_save(const clap_plugin_t *plugin, const clap_ostream_t *stream) {
    const Reed *reed = (const Reed *) plugin->plugin_data;
    const uint32_t header[2] = {STATE_VERSION, PARAMS};
    if (!write_all(stream, "REED", 4) || !write_all(stream, header, sizeof(header))) {return false;}
    for (int index = 0; index < PARAMS; index++) {
        if (!write_all(stream, &table[index].id, 4) || !write_all(stream, &reed->values[index], 8)) {return false;}
    }
    return true;
}

static bool state_load(const clap_plugin_t *plugin, const clap_istream_t *stream) {
    Reed *reed = (Reed *) plugin->plugin_data;
    char magic[4];
    uint32_t header[2];
    double values[PARAMS];
    if (!read_all(stream, magic, 4) || memcmp(magic, "REED", 4) != 0) {return false;}
    if (!read_all(stream, header, sizeof(header)) || header[0] != STATE_VERSION || header[1] > 64) {return false;}
    memcpy(values, reed->values, sizeof(values));
    for (uint32_t row = 0; row < header[1]; row++) {
        clap_id id;
        double value;
        if (!read_all(stream, &id, 4) || !read_all(stream, &value, 8)) {return false;}
        const int index = index_of(id);
        if (index < 0) {continue;}
        if (!(value >= table[index].min && value <= table[index].max)) {return false;}
        values[index] = value;
    }
    memcpy(reed->values, values, sizeof(values));
    if (reed->host_params != NULL) {reed->host_params->rescan(reed->host, CLAP_PARAM_RESCAN_VALUES);}
    return true;
}

static const clap_plugin_state_t state = {.save = state_save, .load = state_load};

static const void *reed_get_extension(const clap_plugin_t *plugin, const char *id) {
    (void) plugin;
    if (strcmp(id, CLAP_EXT_AUDIO_PORTS) == 0) {return &audio_ports;}
    if (strcmp(id, CLAP_EXT_NOTE_PORTS) == 0) {return &note_ports;}
    if (strcmp(id, CLAP_EXT_PARAMS) == 0) {return &params;}
    if (strcmp(id, CLAP_EXT_STATE) == 0) {return &state;}
    return NULL;
}

static const clap_plugin_t *create_plugin(const clap_plugin_factory_t *factory, const clap_host_t *host, const char *plugin_id) {
    (void) factory;
    if (strcmp(plugin_id, descriptor.id) != 0) {return NULL;}
    Reed *reed = (Reed *) calloc(1, sizeof(Reed));
    if (reed == NULL) {return NULL;}
    reed->host = host;
    reed->sample_rate = 48000.0;
    for (int index = 0; index < PARAMS; index++) {reed->values[index] = table[index].initial;}
    reed->plugin = (clap_plugin_t) {
        .desc = &descriptor, .plugin_data = reed, .init = reed_init, .destroy = reed_destroy,
        .activate = reed_activate, .deactivate = reed_noop, .start_processing = reed_start_processing,
        .stop_processing = reed_noop, .reset = reed_reset, .process = reed_process,
        .get_extension = reed_get_extension, .on_main_thread = reed_noop
    };
    return &reed->plugin;
}

static uint32_t get_plugin_count(const clap_plugin_factory_t *factory) {(void) factory; return 1;}

static const clap_plugin_descriptor_t *get_plugin_descriptor(const clap_plugin_factory_t *factory, uint32_t index) {
    (void) factory;
    return index == 0 ? &descriptor : NULL;
}

static const clap_plugin_factory_t factory = {
    .get_plugin_count = get_plugin_count, .get_plugin_descriptor = get_plugin_descriptor, .create_plugin = create_plugin
};

static bool entry_init(const char *path) {(void) path; return true;}

static void entry_deinit(void) {}

static const void *entry_get_factory(const char *id) {return strcmp(id, CLAP_PLUGIN_FACTORY_ID) == 0 ? &factory : NULL;}

CLAP_EXPORT const clap_plugin_entry_t clap_entry = {
    .clap_version = CLAP_VERSION_INIT, .init = entry_init, .deinit = entry_deinit, .get_factory = entry_get_factory
};
